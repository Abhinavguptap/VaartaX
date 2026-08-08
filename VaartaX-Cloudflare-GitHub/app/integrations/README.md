# VaartaX integrations

`browser-companion` is an installable Chrome/Edge Manifest V3 extension. Load that folder as an unpacked extension to place an **Open VaartaX** button on Microsoft Teams, Google Meet, Zoom, and Webex web meetings.

The companion is intentionally permission-light: it opens VaartaX but does not read another platform's audio, chat, participant list, or private meeting data.

Full native integrations require separate provider applications:

- Microsoft Teams: Entra ID application, Teams app manifest, Graph permissions, admin consent, and Teams Store review.
- Google Meet: Google Cloud OAuth application, Meet REST API scopes, Workspace Marketplace configuration, and verification.
- Zoom: Zoom OAuth or Server-to-Server OAuth application, required meeting/recording scopes, webhooks, and Marketplace review.

Until those credentials and approvals exist, VaartaX already supports platform-independent recording upload and AI processing from the main **Meetings** page.
