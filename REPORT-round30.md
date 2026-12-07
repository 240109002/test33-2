# Round 30 (test32): rated FAQ answers say what you chose, announcement length limits

- "Was this helpful?" (AI Assistant and the public Help page): an answer you already rated no longer shows a bare
  "Thanks for your feedback.". It says "You found this helpful." / "You found this not helpful." with a
  "Change" link (answers rated in test31 say "You already rated this answer."). Changing a vote moves the count
  on Admin → FAQ instead of adding a second one (`POST /api/faq/:id/vote` takes an optional `previous`).
- Admin → Announcements: Title up to 30 characters, Message up to 1000. The form shows a live counter
  ("27/30") and stops typing at the limit; the server refuses longer text with a clear message.
- Forms in general: any field can now set `maxlength` and gets the same counter.

Tests: 81/81 (new: changed vote moves the count, announcement limits).
