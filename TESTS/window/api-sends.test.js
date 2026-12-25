import { test } from "node:test";
import assert from "node:assert/strict";

import { bytesText, durationText, MAX_ENDPOINT, MAX_SHOWN, sendsModel, shownEndpoint, shownSends, sortSends, WITHHELD } from "../../src/lib/api-sends.js";

const chr = (n) => String.fromCharCode(n);
const row = (more = {}) => ({ method: "GET", endpoint: "/v1/users", sends: 3, ok: 2, errors: 1, failed: 0, median_ms: 12.5, max_ms: 40, last_status: 200, last_bytes: 512, shape: "{ id: number }", ...more });
const answer = (rows, more = 0) => ({ available: true, reason: null, rows, more });

test("an endpoint is shown without its query, its fragment and what stands before the @", () => {
  assert.equal(shownEndpoint("https://api.example.test/v1/users?token=abc123&x=1"), "https://api.example.test/v1/users");
  assert.equal(shownEndpoint("https://user:s3cret@api.example.test/v1/users"), "https://api.example.test/v1/users");
  assert.equal(shownEndpoint("https://tok@en:pw@api.example.test:8443/a#frag=secret"), "https://api.example.test:8443/a");
  assert.equal(shownEndpoint("user:pw@host.test/path?k=v"), "host.test/path");
  assert.equal(shownEndpoint("/v1/items/{id}?api_key=K"), "/v1/items/{id}");
  assert.equal(shownEndpoint("http://[::1]:8080/x?q=1"), "http://[::1]:8080/x");
});

test("an @ in the path is part of the path", () => {
  assert.equal(shownEndpoint("https://host.test/users/@me"), "https://host.test/users/@me");
  assert.equal(shownEndpoint("/users/@me"), "/users/@me");
});

test("an address whose login cannot be cut out safely is withheld whole", () => {
  assert.equal(shownEndpoint("https://user:pa/ss@host.test/x"), "https://" + WITHHELD);
});

test("an endpoint is one line of limited length, without control characters", () => {
  assert.equal(shownEndpoint(`/a${chr(27)}[31m/b\r\n/c${chr(0x202e)}`), "/a[31m/b/c");
  assert.equal([...shownEndpoint("/" + "x".repeat(1000))].length, MAX_ENDPOINT);
  assert.equal(shownEndpoint(null), "");
});

test("no secret of an answer is in any field of the rows, whatever the engine side let through", () => {
  const model = sendsModel(answer([row({
    endpoint: "https://u:PASSWORD@h.test/p?key=QUERYSECRET#FRAGSECRET", body: "BODYSECRET", headers: { authorization: "HEADERSECRET" },
  })]));
  const seen = JSON.stringify(model);
  for (const secret of ["PASSWORD", "QUERYSECRET", "FRAGSECRET", "BODYSECRET", "HEADERSECRET", "authorization"]) {
    assert.equal(seen.includes(secret), false, secret);
  }
  assert.equal(model.rows[0].endpoint, "https://h.test/p");
});

test("a row carries its numbers, and a number that is none is unknown, not zero", () => {
  const [full, bare] = sendsModel(answer([row(), { method: "post", endpoint: "/a", sends: "3", median_ms: -1 }])).rows;
  assert.deepEqual(full, { method: "GET", endpoint: "/v1/users", sends: 3, notOk: 1, medianMs: 12.5, maxMs: 40, lastStatus: 200, lastBytes: 512, shape: "{ id: number }" });
  assert.deepEqual(bare, { method: "POST", endpoint: "/a", sends: null, notOk: null, medianMs: null, maxMs: null, lastStatus: null, lastBytes: null, shape: null });
});

test("sends that failed and answers with an error count together as not ok", () => {
  assert.equal(sendsModel(answer([row({ errors: 2, failed: 3 })])).rows[0].notOk, 5);
  assert.equal(sendsModel(answer([row({ errors: null, failed: 3 })])).rows[0].notOk, 3);
});

test("the reason for an empty table is one of the known ones, else other", () => {
  assert.equal(sendsModel({ available: false, reason: "no-data" }).reason, "no-data");
  assert.equal(sendsModel({ available: false, reason: "no-sends" }).reason, "no-sends");
  assert.equal(sendsModel({ available: false, reason: "unreadable" }).reason, "unreadable");
  assert.equal(sendsModel({ available: false, reason: "<b>anything</b>" }).reason, "other");
  assert.equal(sendsModel(null).reason, "other");
  assert.equal(sendsModel({ available: true }).reason, "other");
  assert.equal(sendsModel(answer([])).reason, "no-sends");
  assert.equal(sendsModel(answer([{ endpoint: 7 }])).reason, "no-sends");
});

test("the rows sort by a column, an unknown value last in both directions", () => {
  const { rows } = sendsModel(answer([
    row({ endpoint: "/b", sends: 5 }), row({ endpoint: "/a", sends: null }), row({ endpoint: "/c", sends: 9 }), row({ endpoint: "/d", sends: 5 }),
  ]));
  const order = (key, direction) => sortSends(rows, key, direction, "en").map((r) => r.endpoint);
  assert.deepEqual(order("sends", "descending"), ["/c", "/b", "/d", "/a"]);
  assert.deepEqual(order("sends", "ascending"), ["/b", "/d", "/c", "/a"]);
  assert.deepEqual(order("endpoint", "descending"), ["/d", "/c", "/b", "/a"]);
});

test("endpoints sort like names with numbers in them", () => {
  const { rows } = sendsModel(answer([row({ endpoint: "/v10/x" }), row({ endpoint: "/v2/x" }), row({ endpoint: "/V1/x" })]));
  assert.deepEqual(sortSends(rows, "endpoint", "ascending", "en").map((r) => r.endpoint), ["/V1/x", "/v2/x", "/v10/x"]);
});

test("many endpoints: a limited number is shown and the rest is counted, with what was cut before", () => {
  const { rows, more } = sendsModel(answer(Array.from({ length: MAX_SHOWN + 12 }, (_, i) => row({ endpoint: `/e/${i}` })), 7));
  const shown = shownSends(sortSends(rows, "endpoint", "ascending", "en"), more);
  assert.equal(shown.rows.length, MAX_SHOWN);
  assert.equal(shown.hidden, 19);
  assert.deepEqual(shownSends(rows.slice(0, 3), 0), { rows: rows.slice(0, 3), hidden: 0 });
});

test("a size and a duration read as short texts, and unknown stays unknown", () => {
  assert.equal(bytesText(512, "en"), "512 B");
  assert.equal(bytesText(1400, "en"), "1.4 kB");
  assert.equal(bytesText(3_200_000, "en"), "3.2 MB");
  assert.equal(bytesText(1400, "de"), "1,4 kB");
  assert.equal(bytesText(null, "en"), null);
  assert.equal(durationText(12.44, "en"), "12 ms");
  assert.equal(durationText(3.26, "en"), "3.3 ms");
  assert.equal(durationText(1500, "en"), "1.5 s");
  assert.equal(durationText(null, "en"), null);
});
