(() => {
  "use strict";

  const sun = 800, clouds = 160, rain = 220, clearing = 120;
  const rainAt = sun + clouds;
  const clearAt = rainAt + rain;
  const cycle = clearAt + clearing;
  const labels = Object.freeze({ sunny: "晴天", cloudy: "多雲", rainy: "下雨" });
  const position = (tick, start) => (tick - start) % cycle;
  const phase = (age) => age < sun ? "sunny" : age < rainAt ? "cloudy" : age < clearAt ? "rainy" : "cloudy";
  const smooth = (t) => t * t * (3 - 2 * t);

  function sample(tick, start, fraction = 0) {
    const age = position(tick, start) + fraction;
    let cover = 0, rainfall = 0;
    if (age >= clearAt) cover = 1 - smooth((age - clearAt) / clearing);
    else if (age >= rainAt) {
      cover = 1;
      rainfall = smooth(Math.min(1, (age - rainAt + 1) / 18, (clearAt - age) / 22));
    } else if (age >= sun) cover = smooth((age - sun) / clouds);
    return { cover, rainfall };
  }

  const weather = Object.freeze({ position, phase, sample, labels, sun, rainAt, clearAt, cycle });
  if (typeof module === "object") module.exports = weather;
  else globalThis.HiveWeather = weather;
})();
