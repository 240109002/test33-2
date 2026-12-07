# Round 27 (test29): Statistics page removed

At the owner's request the admin Statistics page is gone: menu item, page, charts and `GET /api/admin/stats`.
The admin portal now opens on **Faculties** (also from the user menu and the account page). The Password resets
badge in the menu reads the new small endpoint `GET /api/admin/badges` (`{ passwordResetRequests }`).
Tests: 83/83 (the statistics test was removed; badge and role checks use `/api/admin/badges`).
