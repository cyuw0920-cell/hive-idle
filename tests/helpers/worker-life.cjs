function withoutLife(state) {
  const { nextWorkerId, speed, pendingMs, bees, ...core } = state;
  return { ...core, bees: bees.map(({ id, bornAt, lifespanTicks, ...trip }) => trip) };
}

module.exports = { withoutLife };
