// Older saves have no worker life fields (before v6) and no stamina (before v14). Migration gives every bee a
// full stamina; tests that check the migration itself assert that value (save-v14.test.cjs).
function withoutLife(state) {
  const { nextWorkerId, speed, pendingMs, bees, ...core } = state;
  return { ...core, water: bees.reduce((sum, bee) => sum + (bee.heldWater || 0), 0),
    bees: bees.map(({ id, bornAt, lifespanTicks, heldWater, stamina, ...trip }) => trip) };
}

// GAME-036: the same state without the v14 stamina field.
function withoutStamina(state) {
  return { ...state, bees: state.bees.map(({ stamina, ...bee }) => bee) };
}

module.exports = { withoutLife, withoutStamina };
