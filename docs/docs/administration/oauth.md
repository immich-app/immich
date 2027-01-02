# OAuth authentication

This page contains details about using OAuth in Immich.

:::tip
Unable to set `app.immich:///oauth-callback` as a valid redirect URI? See [Mobile Redirect URI](#mobile-redirect-uri) for an alternative solution.
:::

## Overview

Immich supports 3rd party authentication via [OpenID Connect][oidc] (OIDC), an identity layer built on top of OAuth2. OIDC is supported by most identity providers, including:

- [Authentik](https://integrations.goauthentik.io/media/immich/)
- [Authelia](https://www.authelia.com/integration/openid-connect/immich/)
- [Okta](https://www.okta.com/openid-connect/)
- [Google](https://developers.google.com/identity/openid-connect/openid-connect)
- [Keycloak](https://www.keycloak.org)

## Prerequisites

Before enabling OAuth in Immich, a new client application needs to be configured in the 3rd-party authentication server. While the specifics of this setup vary from provider to provider, the general approach should be the same.

1. Create a new (Client) Application
   1. The **Provider** type should be `OpenID Connect` or `OAuth2`
   2. The **Client type** should be `Confidential`
   3. The **Application** type should be `Web`
   4. The **Grant** type should be `Authorization Code`

2. Configure Redirect URIs/Origins

   The **Sign-in redirect URIs** should include:
   - `app.immich:///oauth-callback` - for logging in with OAuth from the [Mobile App](/features/mobile-app.mdx)
   - `http://DOMAIN:PORT/auth/login` - for logging in with OAuth from the Web Client
   - `http://DOMAIN:PORT/user-settings` - for manually linking OAuth in the Web Client

   Redirect URIs should contain all the domains you will be using to access Immich. Some examples include:

   Mobile
   - `app.immich:///oauth-callback` (You **MUST** include this for iOS and Android mobile apps to work properly)

   Localhost
   - `http://localhost:2283/auth/login`
   - `http://localhost:2283/user-settings`

   Local IP
   - `http://192.168.0.200:2283/auth/login`
   - `http://192.168.0.200:2283/user-settings`

   Hostname
   - `https://immich.example.com/auth/login`
   - `https://immich.example.com/user-settings`

3. Configure Backchannel logout URL

   If the authentication server supports it, the **Backchannel logout URL** can be specified, and it is of the form: `http://DOMAIN:PORT/api/oauth/backchannel-logout`.

## Enable OAuth

Once you have a new OAuth client application configured, Immich can be configured using the Administration Settings page, available on the web (Administration -> Settings).

| Setting                                              | Type    | Default                | Description                                                                             |
| ---------------------------------------------------- | ------- | ---------------------- | --------------------------------------------------------------------------------------- |
| Enabled                                              | boolean | false                  | Enable/disable OAuth                                                                    |
| `issuer_url`                                         | URL     | (required)             | Required. Self-discovery URL for client (from previous step)                            |
| `client_id`                                          | string  | (required)             | Required. Client ID (from previous step)                                                |
| `client_secret`                                      | string  | (required)             | Required. Client Secret (previous step)                                                 |
| `scope`                                              | string  | `openid email profile` | Full list of scopes to send with the request (space delimited)                          |
| `id_token_signed_response_alg`                       | string  | RS256                  | The algorithm used to sign the id token (examples: RS256, HS256)                        |
| `userinfo_signed_response_alg`                       | string  | none                   | The algorithm used to sign the userinfo response (examples: RS256, HS256)               |
| `prompt`                                             | string  | (empty)                | Prompt parameter for authorization URL (examples: `select_account`, `login`, `consent`) |
| `end_session_endpoint`                               | URL     | (empty)                | Http(s) alternative end session endpoint (logout URI)                                   |
| Request timeout                                      | string  | 30,000 (30 seconds)    | Number of milliseconds to wait for HTTP requests to complete before giving up           |
| Storage Label Claim                                  | string  | `preferred_username`   | Claim mapping for the user's storage label**¹**                                         |
| Role Claim                                           | string  | `immich_role`          | Claim mapping for the user's role. (should return "user" or "admin")**¹**               |
| Storage Quota Claim                                  | string  | `immich_quota`         | Claim mapping for the user's storage**¹**                                               |
| Default Storage Quota (GiB)                          | number  | 0                      | Default quota for user without storage quota claim (empty for unlimited quota)          |
| Button Text                                          | string  | Login with OAuth       | Text for the OAuth button on the web                                                    |
| Auto Register                                        | boolean | true                   | When true, will automatically register a user the first time they sign in               |
| [Auto Launch](#auto-launch)                          | boolean | false                  | When true, will skip the login page and automatically start the OAuth login process     |
| [Mobile Redirect URI Override](#mobile-redirect-uri) | URL     | (empty)                | Http(s) alternative mobile redirect URI                                                 |

:::note Claim Options [1]

Claims are applied when a user is first registered. On subsequent logins, claims present in the OAuth profile are synchronized to the Immich user profile. Claims that are absent from the profile are left unchanged.

The storage label is an exception: with the default claim (`preferred_username`), it is only set at registration and is not updated on later logins. To keep the storage label in sync with the IdP, configure a different Storage Label Claim (for example `uid`).

The storage quota claim and default quota use whole GiB. Immich shows the equivalent in GB next to the default quota. For example, 25 GiB is about 26.84 GB.

Set the claim to `-1` for unlimited storage, `0` to block uploads, or a positive integer for a fixed quota.

:::

:::info
The Issuer URL should look something like the following, and return a valid JSON document.

- `https://accounts.google.com/.well-known/openid-configuration`
- `http://localhost:9000/application/o/immich/.well-known/openid-configuration`

The `.well-known/openid-configuration` part of the URL is optional and will be automatically added during discovery.
:::

## Auto launch

When Auto Launch is enabled, the login page will automatically redirect the user to the OAuth authorization URL, to login with OAuth. To access the login screen again, use the browser's back button, or navigate directly to `/auth/login?autoLaunch=0`.
Auto Launch can also be enabled on a per-request basis by navigating to `/auth/login?autoLaunch=1`, this can be useful in situations where Immich is called from e.g. Nextcloud using the _External sites_ app and the `oidc` app so as to enable users to directly interact with a logged-in instance of Immich.

## Mobile redirect URI

The redirect URI for the mobile app is `app.immich:///oauth-callback`, which is a [Custom Scheme](https://developer.apple.com/documentation/xcode/defining-a-custom-url-scheme-for-your-app). If this custom scheme is an invalid redirect URI for your OAuth Provider, you can work around this by doing the following:

1. Configure an http(s) endpoint to forwards requests to `app.immich:///oauth-callback`
2. Whitelist the new endpoint as a valid redirect URI with your provider.
3. Specify the new endpoint as the `Mobile Redirect URI Override`, in the OAuth settings.

With these steps in place, you should be able to use OAuth from the [Mobile App](/features/mobile-app.mdx) without a custom scheme redirect URI.

:::info
Immich has a route (`/api/oauth/mobile-redirect`) that is already configured to forward requests to `app.immich:///oauth-callback`, and can be used for step 1.
:::

## Example configuration

<details>
<summary>Authelia example</summary>

### Authelia example

Here's an example of OAuth configured for Authelia:

This assumes there exist an attribute `immichquota` in the user schema, which is used to set the user's storage quota in Immich.
The configuration concerning the quota is optional.

```yaml
authentication_backend:
  ldap:
    # The LDAP server configuration goes here.
    # See: https://www.authelia.com/c/ldap
    attributes:
      extra:
        immichquota: # The attribute name from LDAP
          name: 'immich_quota'
          multi_valued: false
          value_type: 'integer'
identity_providers:
  oidc:
    ## The other portions of the mandatory OpenID Connect 1.0 configuration go here.
    ## See: https://www.authelia.com/c/oidc
    claims_policies:
      immich_policy:
        custom_claims:
          immich_quota:
            attribute: 'immich_quota'
    scopes:
      immich_scope:
        claims:
          - 'immich_quota'

    clients:
      - client_id: 'immich'
        client_name: 'Immich'
        # https://www.authelia.com/integration/openid-connect/frequently-asked-questions/#how-do-i-generate-a-client-identifier-or-client-secret
        client_secret: '$pbkdf2-sha512$310000$c8p78n7pUMln0jzvd4aK4Q$JNRBzwAo0ek5qKn50cFzzvE9RXV88h1wJn5KGiHrD0YKtZaR/nCb2CJPOsKaPK0hjf.9yHxzQGZziziccp6Yng'
        public: false
        require_pkce: true
        pkce_challenge_method: 'S256'
        redirect_uris:
          - 'https://example.immich.app/auth/login'
          - 'https://example.immich.app/user-settings'
          - 'app.immich:///oauth-callback'
        scopes:
          - 'openid'
          - 'profile'
          - 'email'
          - 'immich_scope'
        claims_policy: 'immich_policy'
        response_types:
          - 'code'
        grant_types:
          - 'authorization_code'
        id_token_signed_response_alg: 'RS256'
        userinfo_signed_response_alg: 'RS256'
        token_endpoint_auth_method: 'client_secret_post'
```

Configuration of OAuth in Immich System Settings

| Setting                            | Value                                                               |
| ---------------------------------- | ------------------------------------------------------------------- |
| Issuer URL                         | `https://auth.example.com`                                          |
| Client ID                          | `immich`                                                            |
| Client Secret                      | 0v89FXkQOWO\***\*\*\*\*\***\*\*\***\*\*\*\*\***mprbvXD549HH6s1iw... |
| Token Endpoint Auth Method         | `client_secret_post`                                                |
| Scope                              | `openid email profile immich_scope`                                 |
| ID Token Signed Response Algorithm | RS256                                                               |
| Userinfo Signed Response Algorithm | RS256                                                               |
| End Session Endpoint               | https://auth.example.com/logout?rd=https://immich.example.com/      |
| Storage Label Claim                | `uid`                                                               |
| Storage Quota Claim                | `immich_quota`                                                      |
| Default Storage Quota (GiB)        | 0 (empty for unlimited quota)                                       |
| Button Text                        | Sign in with Authelia (optional)                                    |
| Auto Register                      | Enabled (optional)                                                  |
| Auto Launch                        | Enabled (optional)                                                  |
| Mobile Redirect URI Override       | Disable                                                             |
| Mobile Redirect URI                |                                                                     |

</details>

<details>
<summary>Authentik example</summary>

### Authentik example

Here's an example of OAuth configured for Authentik:

Configuration of Authorised redirect URIs (Authentik OAuth2/OpenID Provider)

<img src={require('./img/authentik-redirect-uris-example.webp').default} width='70%' title="Authentik authorised redirect URIs" />

Configuration of OAuth in Immich System Settings

| Setting                      | Value                                                               |
| ---------------------------- | ------------------------------------------------------------------- |
| Issuer URL                   | `https://authentik.example.com/application/o/immich/`               |
| Client ID                    | AFCj2rM1f4rps**\*\*\*\***\***\*\*\*\***lCLEum6hH9...                |
| Client Secret                | 0v89FXkQOWO\***\*\*\*\*\***\*\*\***\*\*\*\*\***mprbvXD549HH6s1iw... |
| Scope                        | `openid email profile`                                              |
| Signing Algorithm            | RS256                                                               |
| Storage Label Claim          | `preferred_username`                                                |
| Storage Quota Claim          | `immich_quota`                                                      |
| Default Storage Quota (GiB)  | 0 (empty for unlimited quota)                                       |
| Button Text                  | Sign in with Authentik (optional)                                   |
| Auto Register                | Enabled (optional)                                                  |
| Auto Launch                  | Enabled (optional)                                                  |
| Mobile Redirect URI Override | Disable                                                             |
| Mobile Redirect URI          |                                                                     |

</details>

<details>
<summary>Google example</summary>

### Google example

Here's an example of OAuth configured for Google:

Configuration of Authorised redirect URIs (Google Console)

<img src={require('./img/google-redirect-uris-example.webp').default} width='50%' title="Google authorised redirect URIs" />

Configuration of OAuth in Immich System Settings

| Setting                      | Value                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| Issuer URL                   | `https://accounts.google.com`                                                |
| Client ID                    | 7\***\*\*\*\*\*\*\***\*\*\***\*\*\*\*\*\*\***vuls.apps.googleusercontent.com |
| Client Secret                | G\***\*\*\*\*\*\*\***\*\*\***\*\*\*\*\*\*\***OO                              |
| Scope                        | `openid email profile`                                                       |
| Signing Algorithm            | RS256                                                                        |
| Storage Label Claim          | `preferred_username`                                                         |
| Storage Quota Claim          | `immich_quota`                                                               |
| Default Storage Quota (GiB)  | 0 (empty for unlimited quota)                                                |
| Button Text                  | Sign in with Google (optional)                                               |
| Auto Register                | Enabled (optional)                                                           |
| Auto Launch                  | Enabled                                                                      |
| Mobile Redirect URI Override | Enabled (required)                                                           |
| Mobile Redirect URI          | `https://example.immich.app/api/oauth/mobile-redirect`                       |

</details>

<details>
<summary>Keycloak example</summary>

### Keycloak example

Here's an example of OAuth configured for Keycloak:

Create your `immich` client on your Keycloak Realm.

<img src={require('./img/keycloak-general-settings.webp').default} width='100%' title="Keycloak Client general Settings" />
<img src={require('./img/keycloak-access-settings.webp').default} width='100%' title="Keycloak Client Access Settings" />
<img src={require('./img/keycloak-capability-config.webp').default} width='100%' title="Keycloak Client Capability Configuration" />

Configuration of OAuth in Immich System Settings

| Setting                      | Value                                                   |
| ---------------------------- | ------------------------------------------------------- |
| Issuer URL                   | `https://<KEYCLOAK_DOMAIN>/realms/<YOUR_REALM>`         |
| Client ID                    | `immich`                                                |
| Client Secret                | can be obtained from Clients -> `immich` -> Credentials |
| Scope                        | `openid email profile`                                  |
| Signing Algorithm            | RS256                                                   |
| Storage Label Claim          | `preferred_username`                                    |
| Role Claim                   | `immich_role`                                           |
| Storage Quota Claim          | `immich_quota`                                          |
| Default Storage Quota (GiB)  | 0 (empty for unlimited quota)                           |
| Button Text                  | Sign in with Keycloak (recommended)                     |
| Auto Register                | Enabled (optional)                                      |
| Auto Launch                  | Enabled (optional)                                      |
| Mobile Redirect URI Override | Disabled                                                |
| Mobile Redirect URI          |                                                         |

Role Claim can be managed via Client Role. Remember to create a mapper with claim name `immich_role`.

</details>

[oidc]: https://openid.net/connect/
