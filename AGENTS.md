# Speakup Study: working rules

## Avatar system (user-approved, permanent)

- Avatars are reusable molds with interchangeable graphical components: body build, skin tone, expression, hair (front
  and back layers), outfit, shoes and accessory are separate layers on the shared mold geometry.
- Individual items can be freely combined with each other.
- Special sets are exclusive, complete visual packages. Their components cannot be mixed with individual items or with
  other sets.
- Equipping a special set preserves the underlying body, skin tone and facial expression.
- Unequipping a set restores the previous individual customization (the set never overwrites the individual slots).
- Adding ordinary hairstyles, clothing, footwear, accessories or special sets must not require renderer changes:
  new art and data (generator spec, manifest, catalog entry) only.
- All future artwork must follow the established visual quality, geometry and asset specification in
  [docs/avatar-asset-spec.md](docs/avatar-asset-spec.md). The approved C2 results are the visual benchmark;
  image upscaling is not an artistic improvement.
- Reuse the existing `specialSet` slot and `replacesSlots` architecture for sets.

## Avatar constraints that stay fixed unless the user decides otherwise

- No Firestore schema changes; stored IDs (`equipped.*`, `ownedItemIds`) and the firestore.rules allowlists stay.
- Wallet, persistence, inventory, existing item IDs and pricing are not changed by art work.
- Approved generated outputs stay byte-identical unless the user requests a change; the generator verifies its
  source hashes and is deterministic.
- Preserve approved expressions, proportions, silhouettes, colours and artistic identity. No global blur.

## Workflow

- Investigation, implementation, verification and independent review are separate steps. Implementation
  verification and human artistic approval are separate gates.
- Evaluate actual in-app rendering (Shop desktop and mobile, Profile, header, catalog), not only standalone sprites.
- Do not propagate to the wider catalog, commit, push or merge before the user approves the presented results.
