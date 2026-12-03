function withoutLife(state) {
  const { nextWorkerId, speed, pendingMs, bees, ...core } = state;
  return { ...core, water: bees.reduce((sum, bee) => sum + (bee.heldWater || 0), 0),
    bees: bees.map(({ id, bornAt, lifespanTicks, heldWater, ...trip }) => trip) };
}

module.exports = { withoutLife };
