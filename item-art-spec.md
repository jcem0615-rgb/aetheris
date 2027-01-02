# Buff item artwork - specification for 50 icons

Fifty images cover all 200 buff items. An item's art is decided by its **kind**
and **tier**, never its name: every Common `mend` shares one icon.

## Deliver 50 separate files, not one sheet

The previous sheet could not be used tile-for-tile. It had 180 frames instead of 200,
and its order matched the catalogue only to tile 56 before drifting - it assumed ten
kinds in every block, while the pricing rule withholds `surge` and `insight` at tiers
where they do not work. Everything after that point shifted by four, so indexing it
would have put a siege tower on a healing poultice.

**A filename cannot drift out of order.** Use exactly the names in the table; then the
mapping is mechanical and no guesswork is involved.

## Technical

- **256x256 PNG, transparent background.** No frame, no border, no glow behind the object.
- The page draws the tier frame and ring itself, so art that carries its own frame fights it.
- **No text of any kind.** Names come from the catalogue; baked-in captions were garbled last time.
- Object centred, filling about 80% of the canvas, with even margins.
- One light source, upper left, consistent across all 50.
- Tier must read through **material and ornament**, not colour alone - these are seen at 44px
  and next to a coloured ring, so a purely colour-coded tier disappears.

## The ten objects

| kind | named | depicts | what it does |
|---|---|---|---|
| `mend` | POULTICE | a corked round flask of healing draught | restores HP |
| `ward` | AEGIS | a kite shield, face toward the viewer | grants armour |
| `siphon` | LEECHSTONE | a cut faceted gemstone, draining life | damages and heals for part of it |
| `thorns` | BRIAR | a circular wreath of thorns | grants armour and returns damage |
| `bulwark` | BASTION | a squat stone tower with a dark doorway | grants HP and armour together |
| `rally` | WARHORN | a curved battle horn | heals and strengthens the next hit |
| `empower` | WHETSTONE | a rectangular sharpening stone | strengthens the next hit |
| `surge` | ADRENAL | a slim stoppered vial of stimulant | grants action points |
| `insight` | LENS | a round hand lens with a handle | draws a card |
| `purge` | CLEANSER | a teardrop flask of cleansing fluid | heals and clears debuffs |

## The five tiers

| tier | rank | look | adjectives in the item names |
|---|---|---|---|
| I | COMMON | plain, worn, undecorated. Base material only: clay, iron, rough wood. No glow. | CHIPPED, DULL, FADED, PLAIN, ROUGH, SIMPLE, WORN |
| II | RARE | clean and well made. A little silver or polish, one simple engraved line. No glow. | BRIGHT, FINE, KEEN, POLISHED, SILVERED, TEMPERED |
| III | EPIC | arcane. Carved runes, a faint inner light, a violet cast. | ARCANE, BLESSED, ETCHED, GILDED, RUNED |
| IV | LEGENDARY | ornate and golden. Filigree, inlay, a warm radiance. | ANCIENT, ASTRAL, RADIANT, SOVEREIGN |
| V | MYTHIC | mythic. The object is partly energy, with a strong red-gold aura and drifting motes. | ETERNAL, GODFORGED, PRIMORDIAL |

## All 50 files

| # | filename | kind | tier | items using it | examples |
|---|---|---|---|---|---|
| 1 | `item-mend-I.png` | mend | I (COMMON) | 7 | WORN POULTICE / PLAIN POULTICE |
| 2 | `item-mend-II.png` | mend | II (RARE) | 6 | POLISHED POULTICE / KEEN POULTICE |
| 3 | `item-mend-III.png` | mend | III (EPIC) | 5 | RUNED POULTICE / GILDED POULTICE |
| 4 | `item-mend-IV.png` | mend | IV (LEGENDARY) | 4 | ANCIENT POULTICE / RADIANT POULTICE |
| 5 | `item-mend-V.png` | mend | V (MYTHIC) | 3 | ETERNAL POULTICE / GODFORGED POULTICE |
| 6 | `item-ward-I.png` | ward | I (COMMON) | 7 | WORN AEGIS / PLAIN AEGIS |
| 7 | `item-ward-II.png` | ward | II (RARE) | 5 | POLISHED AEGIS / KEEN AEGIS |
| 8 | `item-ward-III.png` | ward | III (EPIC) | 4 | RUNED AEGIS / GILDED AEGIS |
| 9 | `item-ward-IV.png` | ward | IV (LEGENDARY) | 4 | ANCIENT AEGIS / RADIANT AEGIS |
| 10 | `item-ward-V.png` | ward | V (MYTHIC) | 3 | ETERNAL AEGIS / GODFORGED AEGIS |
| 11 | `item-siphon-I.png` | siphon | I (COMMON) | 7 | WORN LEECHSTONE / PLAIN LEECHSTONE |
| 12 | `item-siphon-II.png` | siphon | II (RARE) | 5 | POLISHED LEECHSTONE / KEEN LEECHSTONE |
| 13 | `item-siphon-III.png` | siphon | III (EPIC) | 4 | RUNED LEECHSTONE / GILDED LEECHSTONE |
| 14 | `item-siphon-IV.png` | siphon | IV (LEGENDARY) | 3 | ANCIENT LEECHSTONE / RADIANT LEECHSTONE |
| 15 | `item-siphon-V.png` | siphon | V (MYTHIC) | 3 | ETERNAL LEECHSTONE / GODFORGED LEECHSTONE |
| 16 | `item-thorns-I.png` | thorns | I (COMMON) | 7 | WORN BRIAR / PLAIN BRIAR |
| 17 | `item-thorns-II.png` | thorns | II (RARE) | 5 | POLISHED BRIAR / KEEN BRIAR |
| 18 | `item-thorns-III.png` | thorns | III (EPIC) | 4 | RUNED BRIAR / GILDED BRIAR |
| 19 | `item-thorns-IV.png` | thorns | IV (LEGENDARY) | 3 | ANCIENT BRIAR / RADIANT BRIAR |
| 20 | `item-thorns-V.png` | thorns | V (MYTHIC) | 3 | ETERNAL BRIAR / GODFORGED BRIAR |
| 21 | `item-bulwark-I.png` | bulwark | I (COMMON) | 6 | WORN BASTION / PLAIN BASTION |
| 22 | `item-bulwark-II.png` | bulwark | II (RARE) | 5 | POLISHED BASTION / KEEN BASTION |
| 23 | `item-bulwark-III.png` | bulwark | III (EPIC) | 4 | RUNED BASTION / GILDED BASTION |
| 24 | `item-bulwark-IV.png` | bulwark | IV (LEGENDARY) | 3 | ANCIENT BASTION / RADIANT BASTION |
| 25 | `item-bulwark-V.png` | bulwark | V (MYTHIC) | 2 | ETERNAL BASTION / GODFORGED BASTION |
| 26 | `item-rally-I.png` | rally | I (COMMON) | 6 | WORN WARHORN / PLAIN WARHORN |
| 27 | `item-rally-II.png` | rally | II (RARE) | 5 | POLISHED WARHORN / KEEN WARHORN |
| 28 | `item-rally-III.png` | rally | III (EPIC) | 4 | RUNED WARHORN / GILDED WARHORN |
| 29 | `item-rally-IV.png` | rally | IV (LEGENDARY) | 3 | ANCIENT WARHORN / RADIANT WARHORN |
| 30 | `item-rally-V.png` | rally | V (MYTHIC) | 2 | ETERNAL WARHORN / GODFORGED WARHORN |
| 31 | `item-empower-I.png` | empower | I (COMMON) | 6 | WORN WHETSTONE / PLAIN WHETSTONE |
| 32 | `item-empower-II.png` | empower | II (RARE) | 5 | POLISHED WHETSTONE / KEEN WHETSTONE |
| 33 | `item-empower-III.png` | empower | III (EPIC) | 4 | RUNED WHETSTONE / GILDED WHETSTONE |
| 34 | `item-empower-IV.png` | empower | IV (LEGENDARY) | 3 | ANCIENT WHETSTONE / RADIANT WHETSTONE |
| 35 | `item-empower-V.png` | empower | V (MYTHIC) | 2 | ETERNAL WHETSTONE / GODFORGED WHETSTONE |
| 36 | `item-surge-I.png` | surge | I (COMMON) | 3 | SIMPLE ADRENAL / ROUGH ADRENAL |
| 37 | `item-surge-II.png` | surge | II (RARE) | 4 | KEEN ADRENAL / SILVERED ADRENAL |
| 38 | `item-surge-III.png` | surge | III (EPIC) | 4 | RUNED ADRENAL / GILDED ADRENAL |
| 39 | `item-surge-IV.png` | surge | IV (LEGENDARY) | 3 | ANCIENT ADRENAL / RADIANT ADRENAL |
| 40 | `item-surge-V.png` | surge | V (MYTHIC) | 2 | ETERNAL ADRENAL / GODFORGED ADRENAL |
| 41 | `item-insight-I.png` | insight | I (COMMON) | 1 | FADED LENS |
| 42 | `item-insight-II.png` | insight | II (RARE) | 3 | SILVERED LENS / TEMPERED LENS |
| 43 | `item-insight-III.png` | insight | III (EPIC) | 3 | GILDED LENS / ARCANE LENS |
| 44 | `item-insight-IV.png` | insight | IV (LEGENDARY) | 3 | ANCIENT LENS / RADIANT LENS |
| 45 | `item-insight-V.png` | insight | V (MYTHIC) | 2 | ETERNAL LENS / GODFORGED LENS |
| 46 | `item-purge-I.png` | purge | I (COMMON) | 6 | WORN CLEANSER / PLAIN CLEANSER |
| 47 | `item-purge-II.png` | purge | II (RARE) | 5 | POLISHED CLEANSER / KEEN CLEANSER |
| 48 | `item-purge-III.png` | purge | III (EPIC) | 4 | RUNED CLEANSER / GILDED CLEANSER |
| 49 | `item-purge-IV.png` | purge | IV (LEGENDARY) | 3 | ANCIENT CLEANSER / RADIANT CLEANSER |
| 50 | `item-purge-V.png` | purge | V (MYTHIC) | 2 | ETERNAL CLEANSER / GODFORGED CLEANSER |

Total: **50 files covering 200 items**.

Counts are uneven on purpose - `insight` Common covers 1 item, `mend` Common covers 7 -
because the pricing rule withholds some kinds at some tiers. Every one of the 50 is still
needed; none can be skipped.

## If a single sheet is unavoidable

Lay it out **10 columns x 5 rows**: columns are the kinds in the order listed above
(mend, ward, siphon, thorns, bulwark, rally, empower, surge, insight, purge), rows are
tiers I to V top to bottom. Equal cells, no captions, no header banner. That grid is
self-describing, so it cannot drift the way the last one did.
