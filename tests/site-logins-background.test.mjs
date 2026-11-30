// Node unit tests for the scheme-insensitive get-logins forwarding.
//
// Run with: node --test tests/site-logins-background.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

// background.js registers a runtime listener at import time. A minimal stub is
// enough; the tests only call the exported helpers.
globalThis.browser = {
    runtime: {
        onMessage: { addListener() {} },
        sendNativeMessage: async () => ({ success: true }),
    },
    storage: {
        local: { get: async () => ({}) },
        onChanged: { addListener() {} },
    },
};

const backgroundURL = new URL(
    "../SafariKeePassXC Extension/Resources/background.js",
    import.meta.url
);
const { __test } = await import(backgroundURL.href);
const { forwardGetLogins } = __test;

// Answer each native request from a per-URL map and record the URLs asked for.
function stubNative(answers) {
    const asked = [];
    globalThis.browser.runtime.sendNativeMessage = async (_appId, message) => {
        asked.push(message.url);
        const answer = answers[message.url];
        if (answer instanceof Error) throw answer;
        return answer;
    };
    return asked;
}

const entry = (uuid, name = uuid) => ({ uuid, name, login: "user", password: "pass" });

test("queries both schemes and merges entries by UUID", async () => {
    const asked = stubNative({
        "https://example.com/login": {
            success: true,
            result: { count: 1, entries: [entry("https-entry")] },
        },
        "http://example.com/login": {
            success: true,
            result: { count: 2, entries: [entry("https-entry"), entry("http-entry")] },
        },
    });

    const response = await forwardGetLogins(
        { id: 7, action: "get-logins", url: "https://example.com/login" },
        { tab: { id: 1 }, url: "https://example.com/login" }
    );

    assert.deepEqual(asked, ["https://example.com/login", "http://example.com/login"]);
    assert.equal(response.success, true);
    assert.equal(response.id, 7);
    assert.equal(response.result.count, 2);
    assert.deepEqual(response.result.entries.map((e) => e.uuid), ["https-entry", "http-entry"]);
});

test("an http page asks its own scheme first", async () => {
    const asked = stubNative({
        "http://example.com": { success: true, result: { count: 0, entries: [] } },
        "https://example.com/": { success: true, result: { count: 0, entries: [] } },
    });

    await forwardGetLogins(
        { id: 1, action: "get-logins", url: "http://example.com" },
        { tab: { id: 1 }, url: "http://example.com" }
    );

    assert.deepEqual(asked, ["http://example.com/", "https://example.com/"]);
});

test("the page URL comes from the sender, not the message", async () => {
    const asked = stubNative({
        "https://real.example/": { success: true, result: { count: 0, entries: [] } },
        "http://real.example/": { success: true, result: { count: 0, entries: [] } },
    });

    await forwardGetLogins(
        { id: 1, action: "get-logins", url: "https://attacker.example/" },
        { tab: { id: 1 }, url: "https://real.example/" }
    );

    assert.deepEqual(asked, ["https://real.example/", "http://real.example/"]);
});

test("a tab sender without a URL fails closed", async () => {
    const asked = stubNative({});

    const response = await forwardGetLogins(
        { id: 1, action: "get-logins", url: "https://attacker.example/" },
        { tab: { id: 1 }, url: "" }
    );

    assert.deepEqual(asked, []);
    assert.equal(response.success, false);
    assert.equal(response.error, "no_sender_url");
});

test("the popup's own URL is used when there is no tab sender", async () => {
    const asked = stubNative({
        "http://example.com/": { success: true, result: { count: 0, entries: [] } },
        "https://example.com/": { success: true, result: { count: 0, entries: [] } },
    });

    await forwardGetLogins(
        { id: 1, action: "get-logins", url: "http://example.com" },
        {}
    );

    assert.deepEqual(asked, ["http://example.com/", "https://example.com/"]);
});

test("submitUrl follows each variant's scheme", async () => {
    const asked = [];
    globalThis.browser.runtime.sendNativeMessage = async (_appId, message) => {
        asked.push({ url: message.url, submitUrl: message.submitUrl });
        return { success: true, result: { count: 0, entries: [] } };
    };

    await forwardGetLogins(
        {
            id: 1,
            action: "get-logins",
            url: "https://example.com/login",
            submitUrl: "https://example.com/submit",
        },
        { tab: { id: 1 }, url: "https://example.com/login" }
    );

    assert.deepEqual(asked, [
        { url: "https://example.com/login", submitUrl: "https://example.com/submit" },
        { url: "http://example.com/login", submitUrl: "http://example.com/submit" },
    ]);
});

test("one failing scheme still returns the other scheme's entries", async () => {
    stubNative({
        "https://example.com/": { success: false, error: "keepassxc_error 15: No logins found" },
        "http://example.com/": { success: true, result: { count: 1, entries: [entry("http-entry")] } },
    });

    const response = await forwardGetLogins(
        { id: 2, action: "get-logins", url: "https://example.com/" },
        { tab: { id: 1 }, url: "https://example.com/" }
    );

    assert.equal(response.success, true);
    assert.deepEqual(response.result.entries.map((e) => e.uuid), ["http-entry"]);
});

test("both schemes failing keeps the first error", async () => {
    stubNative({
        "https://example.com/": { success: false, error: "database_locked" },
        "http://example.com/": { success: false, error: "keepassxc_error 15: No logins found" },
    });

    const response = await forwardGetLogins(
        { id: 3, action: "get-logins", url: "https://example.com/" },
        { tab: { id: 1 }, url: "https://example.com/" }
    );

    assert.equal(response.success, false);
    assert.equal(response.error, "database_locked");
});

test("a real error wins over a benign empty answer", async () => {
    stubNative({
        "https://example.com/": { success: false, error: "keepassxc_error 15: No logins found" },
        "http://example.com/": { success: false, error: "database_locked" },
    });

    const response = await forwardGetLogins(
        { id: 3, action: "get-logins", url: "https://example.com/" },
        { tab: { id: 1 }, url: "https://example.com/" }
    );

    assert.equal(response.success, false);
    assert.equal(response.error, "database_locked");
});

test("two empty successes return an empty success", async () => {
    stubNative({
        "https://example.com/": { success: true, result: { count: 0, entries: [] } },
        "http://example.com/": { success: true, result: { count: 0, entries: [] } },
    });

    const response = await forwardGetLogins(
        { id: 3, action: "get-logins", url: "https://example.com/" },
        { tab: { id: 1 }, url: "https://example.com/" }
    );

    assert.equal(response.success, true);
    assert.deepEqual(response.result, { count: 0, entries: [] });
});

test("a thrown request is treated as a failed scheme", async () => {
    stubNative({
        "https://example.com/": new Error("host_app_not_running"),
        "http://example.com/": { success: true, result: { count: 1, entries: [entry("http-entry")] } },
    });

    const response = await forwardGetLogins(
        { id: 4, action: "get-logins", url: "https://example.com/" },
        { tab: { id: 1 }, url: "https://example.com/" }
    );

    assert.equal(response.success, true);
    assert.deepEqual(response.result.entries.map((e) => e.uuid), ["http-entry"]);
});

test("synthetic by-uuid lookups are forwarded untouched", async () => {
    const asked = stubNative({
        "keepassxc://by-uuid/abc": { success: true, result: { count: 1, entries: [entry("abc")] } },
    });

    const response = await forwardGetLogins(
        { id: 5, action: "get-logins", url: "keepassxc://by-uuid/abc" },
        {}
    );

    assert.deepEqual(asked, ["keepassxc://by-uuid/abc"]);
    assert.deepEqual(response.result.entries.map((e) => e.uuid), ["abc"]);
});
