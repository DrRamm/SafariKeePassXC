// Unit tests for the scheme-insensitive URL helpers.
//
// Run with: node --test tests/site-url.test.mjs

import assert from "node:assert";
import test from "node:test";

const moduleUrl = new URL(
    "../SafariKeePassXC Extension/Resources/site-url.js",
    import.meta.url
);
const {
    stripScheme,
    schemeOf,
    withScheme,
    pageVariants,
    mergeSiteEntries,
} = await import(moduleUrl.href);

test("stripScheme removes the scheme and lowercases", () => {
    assert.equal(stripScheme("https://GitHub.com/foo"), "github.com/foo");
    assert.equal(stripScheme("http://github.com"), "github.com");
    assert.equal(stripScheme("  HTTP://Example.COM/Path  "), "example.com/path");
    assert.equal(stripScheme("github.com"), "github.com");
    assert.equal(stripScheme("keepassxc://by-uuid/abc"), "by-uuid/abc");
    assert.equal(stripScheme(""), "");
    assert.equal(stripScheme(null), "");
    assert.equal(stripScheme(undefined), "");
});

test("schemeOf reports only http and https", () => {
    assert.equal(schemeOf("https://example.com"), "https");
    assert.equal(schemeOf("http://example.com"), "http");
    assert.equal(schemeOf("keepassxc://by-uuid/abc"), null);
    assert.equal(schemeOf("not a url"), null);
    assert.equal(schemeOf(null), null);
});

test("withScheme swaps the scheme and drops the default port", () => {
    assert.equal(withScheme("https://example.com/login", "http"), "http://example.com/login");
    assert.equal(withScheme("http://example.com", "https"), "https://example.com/");
    assert.equal(withScheme("https://example.com:443/login", "http"), "http://example.com/login");
    assert.equal(withScheme("http://example.com:80/login", "https"), "https://example.com/login");
    assert.equal(withScheme("https://example.com:8443/login", "http"), "http://example.com:8443/login");
    assert.equal(withScheme("not a url", "https"), null);
});

test("pageVariants puts the page's own scheme first", () => {
    assert.deepEqual(pageVariants("https://example.com/a?b=1"), [
        "https://example.com/a?b=1",
        "http://example.com/a?b=1",
    ]);
    assert.deepEqual(pageVariants("http://example.com/a"), [
        "http://example.com/a",
        "https://example.com/a",
    ]);
});

test("pageVariants leaves synthetic and unparsable URLs alone", () => {
    assert.deepEqual(pageVariants("keepassxc://by-uuid/abc"), ["keepassxc://by-uuid/abc"]);
    assert.deepEqual(pageVariants("not a url"), ["not a url"]);
    assert.deepEqual(pageVariants(""), [""]);
    assert.deepEqual(pageVariants(null), [null]);
});

test("mergeSiteEntries deduplicates by UUID and keeps order", () => {
    const merged = mergeSiteEntries(
        [{ uuid: "a", name: "A" }, { uuid: "b", name: "B" }],
        [{ uuid: "b", name: "B again" }, { uuid: "c", name: "C" }]
    );
    assert.deepEqual(merged.map((entry) => entry.uuid), ["a", "b", "c"]);
    assert.equal(merged[1].name, "B");
});

test("mergeSiteEntries tolerates non-arrays and missing UUIDs", () => {
    assert.deepEqual(mergeSiteEntries(null, undefined), []);
    assert.deepEqual(
        mergeSiteEntries([{ name: "one" }], [{ name: "two" }]).map((entry) => entry.name),
        ["one", "two"]
    );
});

test("mergeSiteEntries keeps entries with an empty UUID", () => {
    const merged = mergeSiteEntries(
        [{ uuid: "", name: "one" }, { uuid: "", name: "two" }],
        [{ uuid: "", name: "three" }]
    );
    assert.deepEqual(merged.map((entry) => entry.name), ["one", "two", "three"]);
});
