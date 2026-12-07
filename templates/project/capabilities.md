
## Capabilities

Capabilities resolve in this order: `.aai/skills/<name>/` (this folder's fork)
→ `.ailib/<name>/` (vendored, pinned) → `~/.ailib/library/<name>/` (the user's
canonical library). This lookup is the one exception to reading only this folder.
Installed copies are read-only: to change one, fork it into `.aai/skills/`.
