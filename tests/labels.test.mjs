import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderLabel } from "../web/lib/labels.js";

const cases = JSON.parse(readFileSync(new URL("./label_cases.json", import.meta.url), "utf8"));

for (const c of cases) {
    test(`${JSON.stringify(c.template)} with ${JSON.stringify(c.values)}`, () => {
        assert.equal(renderLabel(c.template, c.values, c.fields, c.index), c.expect);
    });
}
