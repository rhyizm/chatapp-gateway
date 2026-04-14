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

resource app 'Microsoft.Graph/applications@v1.0' = {
  uniqueName: appUniqueName
  displayName: appDisplayName
  signInAudience: 'AzureADMyOrg'
  api: {
    requestedAccessTokenVersion: 2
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
