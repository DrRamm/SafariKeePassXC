// Unit tests for the popup's search filter.
//
// Run with: node --test tests/popup-search.test.mjs

import assert from "node:assert";
import test from "node:test";

const moduleUrl = new URL(
    "../SafariKeePassXC Extension/Resources/popup-search.js",
    import.meta.url
);
const { filterEntries, filterDatabaseEntries } = await import(moduleUrl.href);

const entries = [
    { uuid: "1", name: "GitHub", login: "octocat", group: "Development", domain: "github.com" },
    { uuid: "2", name: "Example", login: "user@example.com", group: "Hosting", domain: "example.com" },
    { uuid: "3", name: "Bank", login: "+1 555", group: "Finance", domain: "bank.example.com" },
];

test("an empty query returns every entry", () => {
    assert.deepEqual(filterEntries(entries, "").map((entry) => entry.uuid), ["1", "2", "3"]);
    assert.deepEqual(filterEntries(entries, "   ").map((entry) => entry.uuid), ["1", "2", "3"]);
});

test("matches name, login, group and domain case-insensitively", () => {
    assert.deepEqual(filterEntries(entries, "github").map((entry) => entry.uuid), ["1"]);
    assert.deepEqual(filterEntries(entries, "OCTOCAT").map((entry) => entry.uuid), ["1"]);
    assert.deepEqual(filterEntries(entries, "hosting").map((entry) => entry.uuid), ["2"]);
    assert.deepEqual(filterEntries(entries, "example.com").map((entry) => entry.uuid), ["2", "3"]);
});

test("returns no matches for an unknown query", () => {
    assert.deepEqual(filterEntries(entries, "nothing"), []);
});

test("tolerates missing fields and a non-array input", () => {
    assert.deepEqual(filterEntries([{ uuid: "4", name: "Only name" }], "only"), [{ uuid: "4", name: "Only name" }]);
    assert.deepEqual(filterEntries(null, "x"), []);
    assert.deepEqual(filterEntries(entries, null).length, 3);
});

const databaseEntries = [
    { uuid: "a", name: "GitHub", url: "https://github.com" },
    { uuid: "b", name: "Router", url: "https://192.168.1.1" },
    { uuid: "c", name: "No URL" },
];

test("database search matches title and URL case-insensitively", () => {
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "github").map((entry) => entry.uuid), ["a"]);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "GITHUB.COM").map((entry) => entry.uuid), ["a"]);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "192.168").map((entry) => entry.uuid), ["b"]);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "no url").map((entry) => entry.uuid), ["c"]);
});

test("database search ignores the http/https scheme", () => {
    const mixed = [
        { uuid: "http", name: "Plain", url: "http://example.com/login" },
        { uuid: "https", name: "Secure", url: "https://example.com/login" },
    ];

    assert.deepEqual(
        filterDatabaseEntries(mixed, "https://example.com").map((entry) => entry.uuid),
        ["http", "https"]
    );
    assert.deepEqual(
        filterDatabaseEntries(mixed, "http://example.com").map((entry) => entry.uuid),
        ["http", "https"]
    );
    assert.deepEqual(
        filterDatabaseEntries(mixed, "https://example.com/login").map((entry) => entry.uuid),
        ["http", "https"]
    );
    assert.deepEqual(
        filterDatabaseEntries(mixed, "EXAMPLE.COM").map((entry) => entry.uuid),
        ["http", "https"]
    );
});

test("database search keeps matching a bare scheme", () => {
    const mixed = [
        { uuid: "http", name: "Plain", url: "http://example.com" },
        { uuid: "https", name: "Secure", url: "https://example.com" },
    ];

    assert.deepEqual(
        filterDatabaseEntries(mixed, "http").map((entry) => entry.uuid),
        ["http", "https"]
    );
    assert.deepEqual(
        filterDatabaseEntries(mixed, "https").map((entry) => entry.uuid),
        ["https"]
    );
});

test("database search returns nothing for an empty query", () => {
    assert.deepEqual(filterDatabaseEntries(databaseEntries, ""), []);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "   "), []);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, null), []);
});

test("database search tolerates missing fields and a non-array input", () => {
    assert.deepEqual(filterDatabaseEntries([{ uuid: "d" }], "x"), []);
    assert.deepEqual(filterDatabaseEntries(null, "x"), []);
    assert.deepEqual(filterDatabaseEntries(databaseEntries, "nothing"), []);
});
