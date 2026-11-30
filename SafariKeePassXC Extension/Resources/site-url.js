// Pure URL helpers for matching a page against KeePassXC entries.
//
// KeePassXC compares the scheme of an entry's URL with the scheme of the page
// URL, so an entry stored as http:// never matches an https:// page. The
// extension cannot change the entry, so it normalizes the page URL instead:
// the popup and the background query KeePassXC with both the http and the
// https variant of the page and merge the results.
//
// Kept import-free and DOM-free so it can be unit-tested in Node.

// Lowercase a URL string and drop its scheme, so two URLs can be compared
// without caring about http vs https.
export function stripScheme(url) {
    return String(url ?? "").trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
}

// The scheme of a URL, if it is http or https.
export function schemeOf(url) {
    try {
        const scheme = new URL(url).protocol.replace(/:$/, "");
        return scheme === "https" || scheme === "http" ? scheme : null;
    } catch {
        return null;
    }
}

// Rewrite a URL with another scheme ("https" or "http"). Returns null for
// unparsable URLs. A default port is dropped: leaving it explicit would make
// KeePassXC compare an implicit port 80/443 entry against an explicit one.
export function withScheme(url, scheme) {
    try {
        const parsed = new URL(url);
        parsed.protocol = `${scheme}:`;
        const defaultPort = scheme === "https" ? "443" : "80";
        if (parsed.port === defaultPort) parsed.port = "";
        return parsed.href;
    } catch {
        return null;
    }
}

// The page URL with its own scheme first, then the other one, deduplicated.
// Only http(s) URLs are rewritten: synthetic keepassxc://by-uuid/ lookups and
// anything unparsable are returned untouched.
export function pageVariants(url) {
    if (typeof url !== "string" || url.length === 0) return [url];

    const own = schemeOf(url);
    if (own === null) return [url];

    const order = own === "http" ? ["http", "https"] : ["https", "http"];
    const variants = [];
    for (const scheme of order) {
        const variant = withScheme(url, scheme);
        if (variant && !variants.includes(variant)) variants.push(variant);
    }
    return variants.length > 0 ? variants : [url];
}

// Merge entry lists by UUID. The first occurrence wins, so the page's own
// scheme keeps its KeePassXC ordering ahead of the other scheme's entries.
// An entry without a UUID cannot be deduplicated, so it is always kept.
export function mergeSiteEntries(...lists) {
    const seen = new Set();
    const merged = [];
    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const entry of list) {
            const key = entry?.uuid ? `uuid:${entry.uuid}` : null;
            if (key !== null) {
                if (seen.has(key)) continue;
                seen.add(key);
            }
            merged.push(entry);
        }
    }
    return merged;
}
