@description('Azure region for the Azure Bot resource. Global is recommended for Bot Service.')
param location string = 'global'

@description('Azure Bot resource name. This is also the bot handle.')
param botName string

@description('Bot display name shown in Azure.')
param botDisplayName string = botName

@description('Public bot domain without https://. Example: example.ngrok-free.app')
param botDomain string

@description('Microsoft Entra application client ID used by the bot.')
param microsoftAppId string

@description('Microsoft Entra tenant ID.')
param microsoftAppTenantId string

@secure()
@description('Microsoft Entra application client secret value. Use the secret Value, not the Secret ID.')
param microsoftAppPassword string

@description('Azure Bot OAuth connection setting name. Must match TEAMS_OAUTH_CONNECTION_NAME.')
param oauthConnectionName string = 'Microsoft365'

@description('OAuth scopes requested by the Azure Bot OAuth connection.')
param oauthScopes string = 'openid profile offline_access Files.Read.All Sites.Read.All'

@description('Application ID URI used for Teams SSO token exchange. Must match identifierUris in the app registration and webApplicationInfo.resource in the Teams manifest.')
param applicationIdUri string = 'api://${botDomain}/botid-${microsoftAppId}'

@description('Azure Bot SKU.')
@allowed([
  'F0'
  'S1'
])
param skuName string = 'F0'

@description('Optional resource tags.')
param tags object = {}

var messagingEndpoint = 'https://${botDomain}/api/teams'

resource bot 'Microsoft.BotService/botServices@2023-09-15-preview' = {
  name: botName
  location: location
  kind: 'azurebot'
  sku: {
    name: skuName
  }
  tags: tags
  properties: {
    displayName: botDisplayName
    endpoint: messagingEndpoint
    msaAppId: microsoftAppId
    msaAppTenantId: microsoftAppTenantId
    msaAppType: 'SingleTenant'
    publicNetworkAccess: 'Enabled'
    isStreamingSupported: false
  }
}

resource teamsChannel 'Microsoft.BotService/botServices/channels@2022-09-15' = {
  parent: bot
  name: 'MsTeamsChannel'
  location: location
  properties: {
    channelName: 'MsTeamsChannel'
    properties: {
      isEnabled: true
    }
  }
}

resource oauthConnection 'Microsoft.BotService/botServices/connections@2022-06-15-preview' = {
  parent: bot
  name: oauthConnectionName
  location: location
  properties: {
    clientId: microsoftAppId
    clientSecret: microsoftAppPassword
    scopes: oauthScopes
    serviceProviderId: '30dd229c-58e3-4a48-bdfd-91ec48eb906c'
    serviceProviderDisplayName: 'Azure Active Directory v2'
    parameters: [
      {
        key: 'tenantID'
        value: 'common'
      }
      {
        key: 'tokenExchangeUrl'
        value: applicationIdUri
      }
    ]
  }
}

output botResourceName string = bot.name
output messagingEndpoint string = messagingEndpoint
output microsoftTeamsChannelName string = teamsChannel.name
output oauthConnectionSettingName string = oauthConnection.name
