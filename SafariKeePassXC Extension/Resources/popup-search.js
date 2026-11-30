// Pure entry filtering for the popup's search screen.
//
// Two sources feed the search screen: the logins for the active page (already
// resolved, with username and password) and KeePassXC's whole-database listing
// (title/URL/UUID only). Kept in a separate module so it can be unit-tested in
// Node.

import { stripScheme } from "./site-url.js";

export function filterEntries(entries, query) {
    const list = Array.isArray(entries) ? entries : [];
    const needle = String(query ?? "").trim().toLowerCase();
    if (!needle) return list.slice();

    return list.filter((entry) =>
        [entry?.name, entry?.login, entry?.group, entry?.domain]
            .filter((value) => typeof value === "string" && value.length > 0)
            .some((value) => value.toLowerCase().includes(needle))
    );
}

// The whole-database listing has no username or group, so only the title and
// the URL can match. An empty query returns nothing: the database list is a
// search aid, not a browser.
//
// URLs are also compared without their scheme, so an entry stored as
// http://example.com is found by a https://example.com query and vice versa.
// The raw substring match is kept as well: a query like "http" still finds
// https:// URLs.
export function filterDatabaseEntries(entries, query) {
    const list = Array.isArray(entries) ? entries : [];
    const needle = String(query ?? "").trim().toLowerCase();
    if (!needle) return [];
    const looseNeedle = stripScheme(needle);

    return list.filter((entry) =>
        [entry?.name, entry?.url]
            .filter((value) => typeof value === "string" && value.length > 0)
            .some((value) => {
                const raw = value.toLowerCase();
                if (raw.includes(needle)) return true;
                return looseNeedle.length > 0 && stripScheme(raw).includes(looseNeedle);
            })
    );
}
