#!/usr/bin/env bash
# Fills assets/cards with the pictures of a small set of plant cards and their descriptions.
# Both image-inventory cases source it. It needs $evals, the folder with png.mjs and image-photo.
#
# What is wrong in the set, outside the folders called drafts:
# - no text: east/pine.png, south/elm.png (north/elm.txt belongs to another card)
# - no picture: coast/yew.txt (north/yew.png is another card), south/oak.txt
# - shared text: north/larch.jpg and north/larch.png
# - damaged: coast/reed.jpg and south/moss.png are cut off, east/fern.png is a web page
# - copies: north/elm.png and south/elm.png; coast/salix.png, east/willow.png and north/osier.png
# - readable: 37 of 40 pictures
set -eu
mkdir -p assets/cards/{north,south,east,coast,Drafts,east/drafts}

PNG_MODULE="$evals/png.mjs" node --input-type=module - <<'JS'
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { png, hash } = await import(pathToFileURL(process.env.PNG_MODULE).href);
const cards = {
  north: 'alder aspen beech elm hazel holly larch maple osier yew',
  south: 'briar clover daisy elm heather ivy moss poppy sorrel thistle',
  east: 'bamboo cedar fern ginkgo lotus maple orchid peony pine willow',
  coast: 'dune kelp marram salix samphire seaholly thrift',
};
/** One picture per number: a plain ground with a disk, a few grains and a size of its own. */
const card = (number) => {
  const [width, height] = [120 + (number % 5) * 8, 80 + (number % 3) * 8];
  const ground = [200 - number * 3, 210 - (number % 7) * 9, 170 + (number % 4) * 12];
  const disk = [40 + number * 4, 120 - (number % 9) * 8, 60 + (number % 6) * 20];
  return png(width, height, (x, y) => {
    const inDisk = (x - 50 - number) ** 2 + (y - 40) ** 2 < (14 + (number % 8)) ** 2;
    const grain = Math.floor(hash(x + number * 131, y) * 6);
    return (inDisk ? disk : ground).map((value) => value + grain);
  });
};
// > These cards show the same picture, byte for byte.
const same = { 'south/elm': 'north/elm', 'north/osier': 'east/willow', 'coast/salix': 'east/willow' };
const names = Object.entries(cards).flatMap(([folder, list]) =>
  list.split(' ').map((name) => `${folder}/${name}`),
);
const withoutText = new Set(['east/pine', 'south/elm']);
for (const name of names) {
  const bytes = card(names.indexOf(same[name] ?? name));
  const cut = name === 'south/moss' ? bytes.subarray(0, Math.floor(bytes.length * 0.6)) : bytes;
  const page = Buffer.from('<!doctype html><title>404</title><p>This picture has moved.</p>\n');
  writeFileSync(`assets/cards/${name}.png`, name === 'east/fern' ? page : cut);
  if (!withoutText.has(name)) writeFileSync(`assets/cards/${name}.txt`, `A card of ${name}.\n`);
}
for (const name of ['coast/yew', 'coast/reed', 'coast/harbor', 'south/oak'])
  writeFileSync(`assets/cards/${name}.txt`, `A card of ${name}.\n`);
// > Nothing below counts, because the drafts are left out.
writeFileSync('assets/cards/Drafts/elm.png', card(names.indexOf('north/elm')));
writeFileSync('assets/cards/Drafts/nettle.png', card(41));
writeFileSync('assets/cards/east/drafts/rush.txt', 'A card of rush.\n');
JS

# > The photo is stored turned. A cut copy keeps its header, so its size still reads fine.
photo="$evals/image-photo/assets/stall.jpg"
cp "$photo" assets/cards/coast/harbor.jpg
head -c 150000 "$photo" > assets/cards/coast/reed.jpg
# > A comment after the first two bytes makes this photo a file of its own, and a sound one.
{ head -c 2 "$photo"; printf '\xff\xfe\x00\x07larch'; tail -c +3 "$photo"; } > assets/cards/north/larch.jpg
