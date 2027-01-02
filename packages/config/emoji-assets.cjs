const {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} = require("node:fs");
const path = require("node:path");
const data = require("emojibase-data/en/data.json");

// Metro and Next both need literal asset imports. Only reference recent glyphs
// that the system emoji fonts on older devices may be missing.
function prepareEmojiAssets() {
  const root = path.dirname(
    require.resolve("@sableclient/twemoji-assets/package.json")
  );
  const files = new Set(readdirSync(path.join(root, "72x72")));
  const cases = [];
  for (const entry of data) {
    for (const glyph of [entry, ...(entry.skins ?? [])]) {
      if (glyph.version < 14) {
        continue;
      }
      const name = `${glyph.hexcode.toLowerCase()}.png`;
      const file = files.has(name) ? name : name.replaceAll("-fe0f", "");
      if (files.has(file)) {
        cases.push(
          `case ${JSON.stringify(glyph.emoji)}: return require("@sableclient/twemoji-assets/72x72/${file}");`
        );
      }
    }
  }
  const output = path.join(__dirname, "emoji-images.generated.js");
  const source = [
    "// Twemoji by Twitter, Sable and contributors, CC BY 4.0. See packages/messages/src/emoji-artwork.md.",
    "export function emojiImage(emoji) {",
    "switch (emoji) {",
    ...cases,
    "}",
    "}",
    "",
  ].join("\n");
  if (!existsSync(output) || readFileSync(output, "utf-8") !== source) {
    const temporary = `${output}.${process.pid}.tmp`;
    writeFileSync(temporary, source);
    renameSync(temporary, output);
  }
}

module.exports = { prepareEmojiAssets };
