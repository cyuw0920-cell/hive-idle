(() => {
  "use strict";

  const nursery = typeof module === "object" ? require("./nursery.js") : Nursery;
  const cellCapacity = 36;
  const ripenTicks = 300;
  const usableSlots = (state) => {
    const count = state.cells.length;
    return count - Math.max(state.brood.length, count === 1 ? 0 : nursery.limit(count));
  };
  const amount = (room) => room.fresh.reduce((sum, batch) => sum + batch.amount, room.honey);
  // A partial room waits. Fanning starts only when the cell is at capacity and still holds nectar.
  const processable = (room) => !!room && amount(room) === cellCapacity &&
    room.fresh.some((batch) => batch.amount > 0 && batch.fan < ripenTicks);

  function summary(state) {
    let honey = 0, fresh = 0, occupied = 0;
    for (const room of state.stores) {
      if (!room) continue;
      occupied++;
      honey += room.honey;
      fresh += amount(room) - room.honey;
    }
    return { honey, fresh, occupied, total: honey + fresh, capacity: usableSlots(state) * cellCapacity };
  }

  function deposit(state, incoming, mature = false) {
    if (!incoming) return 0;
    let left = incoming;
    function fill(room) {
      const added = Math.min(left, cellCapacity - amount(room));
      if (!added) return;
      if (mature) room.honey += added;
      else {
        // A batch keeps only the fan ticks it actually receives. Fresh nectar never joins a started batch.
        const previous = room.fresh.at(-1);
        if (previous?.fan === 0) previous.amount += added;
        else room.fresh.push({ amount: added, fan: 0 });
      }
      left -= added;
    }

    let slots = usableSlots(state);
    for (const room of state.stores) {
      if (!room) continue;
      slots--;
      fill(room);
      if (!left) return incoming;
    }
    if (slots <= 0) return incoming - left;
    const brood = new Set(state.brood.map(({ cell }) => cell));
    const queen = state.queen.cell;
    for (let i = 0; left && slots > 0 && i <= state.stores.length; i++) {
      // Prefer an empty room away from the queen. The one-room starting hive can still store food.
      const cell = i === state.stores.length ? queen : i;
      if ((cell === queen && (i < state.stores.length || state.queen.wait)) || state.stores[cell] || brood.has(cell)) continue;
      const room = { honey: 0, fresh: [] };
      state.stores[cell] = room;
      fill(room);
      slots--;
    }
    return incoming - left;
  }

  // One arrived bee adds one fan tick to every nectar batch already in this full cell.
  // Wall-clock time never ripens nectar. Batches that reach the threshold become honey immediately.
  function fan(state, index) {
    const room = state.stores[index];
    if (!processable(room)) return 0;
    let matured = 0;
    const pending = [];
    for (const batch of room.fresh) {
      batch.fan++;
      if (batch.fan >= ripenTicks) {
        room.honey += batch.amount;
        matured += batch.amount;
      } else pending.push(batch);
    }
    room.fresh = pending;
    if (!room.honey && !room.fresh.length) state.stores[index] = null;
    return matured;
  }

  function takeHoney(state, index, amount) {
    const room = state.stores[index];
    if (!room || amount <= 0 || room.honey <= 0) return 0;
    const used = Math.min(amount, room.honey);
    room.honey -= used;
    if (!room.honey && !room.fresh.length) state.stores[index] = null;
    return used;
  }

  function spend(state, price) {
    if (summary(state).honey < price) return false;
    for (const room of state.stores) {
      if (!room || !price) continue;
      const used = Math.min(price, room.honey);
      room.honey -= used;
      price -= used;
    }
    for (let i = 0; i < state.stores.length; i++) {
      const room = state.stores[i];
      if (room && !room.honey && !room.fresh.length) state.stores[i] = null;
    }
    return true;
  }

  function restore(state) {
    if (state.legacyReserve) state.legacyReserve -= deposit(state, state.legacyReserve, true);
  }

  const storage = Object.freeze({
    cellCapacity, ripenTicks, usableSlots, amount, processable, summary, deposit, fan, spend, takeHoney, restore,
  });
  if (typeof module === "object") module.exports = storage;
  else globalThis.HiveStorage = storage;
})();
