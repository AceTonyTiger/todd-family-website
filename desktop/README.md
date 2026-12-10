# Family Photo & Media Sync

The standalone macOS launcher is installed inside the selected archive folder as `Sync Family Photos.command`. Keep its sibling `sync-family-photos.mjs` and `Sync Family Photos.config.json` beside it when moving the archive folder. The config contains only the public Supabase project URL and publishable key and is created with owner-only file permissions.

The launcher reads the existing archive sync credential from macOS Keychain. It does not import GEDCOM, connect to Ancestry, start Docker, or use the website repository or a local Supabase database. It scans the archive recursively, skips `Website Uploads`, previews both directions, and requires typing `SYNC` before transfers. `--preview-only` performs a read-only preview for diagnostics.

Originals are checksum-verified and never deleted or overwritten. Filename conflicts receive a new name. The site’s private photo bucket accepts originals up to 64 MiB and the private video bucket path is limited to 15 MiB per file. Finder tags are merged rather than replaced. Website downloads and their family/story associations are recorded in an owner-only local manifest.

Supabase Storage’s API reports per-bucket usage and per-file limits, but does not report the project-wide quota. Existing Family Stories photos are stored on the website as optimized WebP images, so syncing downloads the stored full rendition and cannot recover the original camera file if it was discarded during website upload.
