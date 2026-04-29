extension microsoftGraph

@description('Microsoft Entra application display name.')
param appDisplayName string

@description('Immutable uniqueName for the Microsoft Graph Bicep application resource. It cannot be changed after creation.')
param appUniqueName string

@description('Include ExternalItem.Read.All delegated permission for Copilot connectors.')
param includeExternalItemReadAll bool = false

var microsoftGraphAppId = '00000003-0000-0000-c000-000000000000'

// Microsoft Graph delegated permission IDs.
// Source: Microsoft Graph permissions reference.
var filesReadAllDelegated = 'df85f4d6-205c-4ac5-a5ea-6bf408dba283'
var sitesReadAllDelegated = '205e70e5-aba6-4c52-a976-6d2d46c48043'
var externalItemReadAllDelegated = '922f9392-b1b7-483c-a4be-0089be7704fb'

// Fixed GUID for the access_as_user scope exposed to Teams SSO.
// Must remain stable across deployments; used as delegatedPermissionId in preAuthorizedApplications.
var accessAsUserScopeId = 'bce82e58-a3ad-4a76-9e71-2dbf2b0cdb72'


resource app 'Microsoft.Graph/applications@v1.0' = {
  uniqueName: appUniqueName
  displayName: appDisplayName
  signInAudience: 'AzureADMyOrg'
  // Azure Bot Service OAuth connection requires this redirect URI to complete the sign-in flow.
  web: {
    redirectUris: [
      'https://token.botframework.com/.auth/web/redirect'
    ]
  }
  // identifierUris must include the app's own appId, which is only known after creation.
  // deploy.sh sets this via `az ad app update` immediately after this deployment completes.
  api: {
    requestedAccessTokenVersion: 2
    oauth2PermissionScopes: [
      {
        adminConsentDescription: 'Teams がユーザーの代わりに API にアクセスできるようにします。'
        adminConsentDisplayName: 'access_as_user'
        id: accessAsUserScopeId
        isEnabled: true
        type: 'User'
        userConsentDescription: 'Teams がユーザーの代わりに API にアクセスできるようにします。'
        userConsentDisplayName: 'access_as_user'
        value: 'access_as_user'
      }
    ]
    // preAuthorizedApplications は oauth2PermissionScopes と同一オペレーションで設定すると
    // Graph API がスコープをまだ認識できずエラーになる。deploy.sh で後から設定する。
  }
  requiredResourceAccess: [
    {
      resourceAppId: microsoftGraphAppId
      resourceAccess: concat([
        {
          id: filesReadAllDelegated
          type: 'Scope'
        }
        {
          id: sitesReadAllDelegated
          type: 'Scope'
        }
      ], includeExternalItemReadAll ? [
        {
          id: externalItemReadAllDelegated
          type: 'Scope'
        }
      ] : [])
    }
  ]
}

resource servicePrincipal 'Microsoft.Graph/servicePrincipals@v1.0' = {
  appId: app.appId
}

output applicationClientId string = app.appId
output applicationObjectId string = app.id
output microsoftAppTenantId string = tenant().tenantId
output servicePrincipalObjectId string = servicePrincipal.id
