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
        const readyAt = state.tick + ripenTicks;
        const previous = room.fresh.at(-1);
        if (previous?.readyAt === readyAt) previous.amount += added;
        else room.fresh.push({ amount: added, readyAt });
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
      if ((i < state.stores.length && cell === queen) || state.stores[cell] || brood.has(cell)) continue;
      const room = { honey: 0, fresh: [] };
      state.stores[cell] = room;
      fill(room);
      slots--;
    }
    return incoming - left;
  }

  function ripen(state) {
    for (const room of state.stores) {
      if (!room) continue;
      while (room.fresh.length && room.fresh[0].readyAt <= state.tick) room.honey += room.fresh.shift().amount;
    }
  }

  function spend(state, price) {
    if (summary(state).total < price) return false;
    for (const room of state.stores) {
      if (!room) continue;
      const used = Math.min(price, room.honey);
      room.honey -= used;
      price -= used;
      if (!price) break;
    }
    for (const room of state.stores) {
      if (!price) break;
      if (!room) continue;
      while (price && room.fresh.length) {
        const batch = room.fresh.at(-1);
        const used = Math.min(price, batch.amount);
        batch.amount -= used;
        price -= used;
        if (!batch.amount) room.fresh.pop();
      }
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

  const storage = Object.freeze({ cellCapacity, ripenTicks, usableSlots, amount, summary, deposit, ripen, spend, restore });
  if (typeof module === "object") module.exports = storage;
  else globalThis.HiveStorage = storage;
})();
