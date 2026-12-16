# McMaster-Carr CAD library integration

## Supported workflow
Global Libraries → **McMaster-Carr** → enter a part number or keywords → **Search site** (opens the official catalog in a new tab) → choose the part and download a CAD file there → return to Taelox → enter/confirm part number and name → select a collection/folder → upload CAD → **Import CAD to library**.

The saved item includes supplier part number, canonical supplier link, name, notes, folder, original filename and format, plus a private owner-scoped R2 CAD asset (max 50 MB). You can search saved items, create nested folders through existing Global Libraries collections, move or rename items, download the original model, and delete the saved item. All endpoints use the same authenticated owner as Studies.

This is an intentionally **human-assisted** connector, not a McMaster scraper. The official product API requires approved customer credentials and a client certificate and does not publish a general keyword-search endpoint. Automated product/CAD retrieval must not be enabled without permission and safe credential handling. See https://www.mcmaster.com/help/api and https://www.mcmaster.com/termsandconditions . No vendor data is obtained in the background.

## Geometry limitations
Native STEP, Parasolid, SolidWorks, STL, JT, and IGES files are stored and can be downloaded unmodified. Imported supplier CAD **does not yet render as or insert into Study geometry**. Geometry conversion to the Taelox GLB mesh pipeline must be implemented and validated as a separate milestone; do not label raw STEP imports as display-ready. Keep precise CAD source separate from simplified collision/display meshes.

## Persistence and migration
Migration `drizzle/0004_mcmaster_parts.sql` adds the owner-scoped `mcmaster_parts` table and does not rewrite existing collections, robot libraries, Studies, or assets. CAD binary data lives in the preexisting private `BUCKET` binding under `<owner>/mcmaster/<sha256>`. Existing `DB` and `BUCKET` bindings are unchanged. The matching schema migration must be applied before publishing the UI.

## Future authorized API
If McMaster authorizes Taelox use in writing, implement a server-side client supporting customer mTLS certificate, login token renewal, Add Product subscription, GET product and CAD endpoints, and rate limits. Keep API credentials exclusively in secret environment bindings and ensure API information is not shared across different users or companies. CAD download URLs returned by the API are relative paths, never trusted arbitrary hosts.
