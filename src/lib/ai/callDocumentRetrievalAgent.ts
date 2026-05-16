import fs from "node:fs";
import path from "node:path";

type ThreadMessage = { user: string; text: string };

type DocumentIndex = {
  asQueryEngine(options?: { similarityTopK?: number }): {
    query(params: { query: string }): Promise<{ toString(): string }>;
  };
};

type StorageContextLike = {
  docStore?: unknown;
  indexStore?: unknown;
  vectorStores?: Record<string, unknown>;
};

type PersistableStore = {
  persist?: (persistPath?: string) => Promise<void> | void;
};

let indexPromise: Promise<DocumentIndex> | null = null;

const DOCUMENT_PATH = path.resolve(
  process.cwd(),
  "resources",
  "rag",
  "frt_mos_20260510_canvas.md",
);
const INDEX_DIR = path.resolve(
  process.cwd(),
  "resources",
  "rag-index",
  "frt_mos_20260510_canvas",
);
const DOC_STORE_PATH = path.join(INDEX_DIR, "doc_store.json");
const INDEX_STORE_PATH = path.join(INDEX_DIR, "index_store.json");
const VECTOR_STORE_PATH = path.join(INDEX_DIR, "vector_store.json");

function hasPersistedIndex(): boolean {
  return (
    fs.existsSync(DOC_STORE_PATH) &&
    fs.existsSync(INDEX_STORE_PATH) &&
    fs.existsSync(VECTOR_STORE_PATH)
  );
}

async function persistStorageContext(storageContext: StorageContextLike): Promise<void> {
  fs.mkdirSync(INDEX_DIR, { recursive: true });
  await (storageContext.docStore as PersistableStore | undefined)?.persist?.(DOC_STORE_PATH);
  await (storageContext.indexStore as PersistableStore | undefined)?.persist?.(INDEX_STORE_PATH);

  for (const vectorStore of Object.values(storageContext.vectorStores ?? {})) {
    await (vectorStore as PersistableStore).persist?.(VECTOR_STORE_PATH);
  }
}

async function getDocumentIndex(): Promise<DocumentIndex> {
  if (!indexPromise) {
    indexPromise = (async () => {
      const {
        Document,
        Settings,
        VectorStoreIndex,
        storageContextFromDefaults,
      } = await import("llamaindex");
      const { OpenAI, OpenAIEmbedding } = await import("@llamaindex/openai");

      Settings.llm = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY || "",
        model: process.env.SLACK_DOCUMENT_AGENT_MODEL || "gpt-5.4-mini",
      });
      Settings.embedModel = new OpenAIEmbedding({
        apiKey: process.env.OPENAI_API_KEY || "",
        model: process.env.SLACK_DOCUMENT_EMBEDDING_MODEL || "text-embedding-3-small",
      });
      Settings.chunkSize = Number(process.env.SLACK_DOCUMENT_CHUNK_SIZE || 1024);
      Settings.chunkOverlap = Number(process.env.SLACK_DOCUMENT_CHUNK_OVERLAP || 128);

      const storageContext = await storageContextFromDefaults({
        persistDir: INDEX_DIR,
      });

      if (hasPersistedIndex()) {
        return VectorStoreIndex.init({ storageContext });
      }

      if (!fs.existsSync(DOCUMENT_PATH)) {
        throw new Error(`RAG document not found: ${DOCUMENT_PATH}`);
      }

      const document = new Document({
        text: fs.readFileSync(DOCUMENT_PATH, "utf8"),
        metadata: {
          fileName: path.basename(DOCUMENT_PATH),
          relativePath: path.join("resources", "rag", path.basename(DOCUMENT_PATH)),
        },
      });

      const index = await VectorStoreIndex.fromDocuments([document], {
        storageContext,
      });
      await persistStorageContext(index.storageContext as StorageContextLike);

      return index;
    })();
  }

  return indexPromise;
}

function formatThreadMessages(messages: ThreadMessage[]): string {
  return messages.length > 0
    ? messages.map((m, i) => `[${i + 1}] ${m.user}: ${m.text}`).join("\n")
    : "（スレッド履歴なし）";
}

export async function callDocumentRetrievalAgent(params: {
  threadMessages: ThreadMessage[];
  userMessage: string;
}): Promise<string> {
  const index = await getDocumentIndex();
  const queryEngine = index.asQueryEngine({
    similarityTopK: Number(process.env.SLACK_DOCUMENT_SIMILARITY_TOP_K || 5),
  });

  const response = await queryEngine.query({
    query: [
      "あなたは社内ドキュメントに基づいて回答するアシスタントです。",
      "取得されたドキュメント内容を根拠として、日本語で簡潔に回答してください。",
      "根拠が見つからない場合は、ドキュメント上では確認できないと明示してください。",
      "回答時は、可能な範囲で該当する文書名や条番号・見出しに触れてください。",
      "",
      `スレッド履歴:\n${formatThreadMessages(params.threadMessages)}`,
      "",
      `ユーザーの質問:\n${params.userMessage}`,
    ].join("\n"),
  });

  return response.toString();
}
