"use strict";

// Эталон использует BigInt и явную арифметику по модулю 2³².
// JSON-ключи заданы литералами. Код приложения здесь не подключается.
const assert = require("node:assert/strict");
const modulus = 4294967296n;

function rotate(word, bits) {
  const factor = 2n ** BigInt(bits);
  return (word * factor) % modulus + word / (modulus / factor);
}

function referenceHash(bytes) {
  let state = 0n;

  for (let start = 0; start < bytes.length; start += 4) {
    const wordBytes = [...bytes.subarray(start, start + 4)];
    const word = wordBytes.reduceRight((value, byte) => 256n * value + BigInt(byte), 0n);
    const product = (word * 3432918353n) % modulus;
    state ^= (rotate(product, 15) * 461845907n) % modulus;
    if (wordBytes.length === 4) {
      state = (5n * rotate(state, 13) + 3864292196n) % modulus;
    }
  }

  state ^= BigInt(bytes.length);
  state = ((state ^ (state / 65536n)) * 2246822507n) % modulus;
  state = ((state ^ (state / 8192n)) * 3266489909n) % modulus;
  return state ^ (state / 65536n);
}

const vectors = [
  ["пустой ввод", "", 0x00000000n],
  ["foo", "foo", 0xf6a5c420n],
  ["hello", "hello", 0x248bfa47n],
  ["кириллица", '["demo-1","Учебный-01"]'],
  ["кавычки и разделители", '["demo|\\"1","synthetic,|42"]'],
  ["граница идентификатора 1", '["demo|a","synthetic-1"]'],
  ["граница идентификатора 2", '["demo","a|synthetic-1"]'],
  ["составной символ", '["demo-2","synthetic-e\u0301"]'],
  ["готовый символ", '["demo-2","synthetic-é"]'],
];

const results = vectors.map(([name, text, knownHash]) => {
  const bytes = Buffer.from(text, "utf8");
  const hash = referenceHash(bytes);
  if (knownHash !== undefined) assert.equal(hash, knownHash, name);
  return {
    name,
    text,
    bytes: bytes.toString("hex"),
    hash: "0x" + hash.toString(16).padStart(8, "0"),
    bucket: Number(hash * 10000n / modulus),
  };
});

console.log(JSON.stringify(results, null, 2));
