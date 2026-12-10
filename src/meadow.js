(() => {
  "use strict";

  const { settings, flowerSites, waterSites, home, beePosition, isWaterTarget, combMotion } = Colony;
  const entryY = 29;
  const indoors = new Set(["rest", "fan", "haul", "receive", "leave", "store"]);

  // GAME-035: the surface side of an entrance. Leaving bees fade in here in the second half of going through;
  // bees bringing nectar fade out here in the first half. Null when the bee is not on this side.
  function gateSide(bee, fraction) {
    const portal = combMotion.portalTicks;
    if (bee.phase === "leave") {
      const through = (bee.elapsed + fraction - bee.exit.walk.steps) / portal;
      return through >= .5 ? Math.min(1, (through - .5) * 2) : null;
    }
    if (bee.phase === "store" && bee.store.stage === "enter") {
      const through = (bee.elapsed + fraction) / portal;
      return through < .5 ? 1 - through * 2 : null;
    }
    return null;
  }
  const palette = [
    ["#e88e3e", "#fff1b7"], ["#8b71b1", "#f6daf6"], ["#c97090", "#fce0dd"],
    ["#6486bc", "#e0ecff"], ["#e88e3e", "#fff1b7"], ["#c97090", "#fce0dd"],
  ];

  function oval(ctx, x, y, rx, ry, color, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawBackground() {
    const surface = document.createElement("canvas");
    surface.width = settings.width;
    surface.height = settings.height;
    const ctx = surface.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 800, 500);
    gradient.addColorStop(0, "#dfeab3");
    gradient.addColorStop(.46, "#cedda0");
    gradient.addColorStop(1, "#a9c986");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, surface.width, surface.height);
    oval(ctx, 302, 224, 146, 58, "#e8edaf77", -.34);
    oval(ctx, 583, 330, 193, 71, "#9ebf7a44", -.29);
    oval(ctx, 498, 167, 134, 48, "#f0edb262", .13);
    oval(ctx, 74, 53, 160, 96, "#edf3c16b", -.3);
    oval(ctx, 859, 447, 172, 98, "#82ae6f66", -.5);

    let seed = 482;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 235; i++) {
      const x = random() * settings.width;
      const y = random() * settings.height;
      const size = 2 + random() * 4;
      ctx.strokeStyle = i % 3 === 0 ? "#f7f5c6ae" : "#678d5373";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x - size, y - size * .55);
      ctx.quadraticCurveTo(x, y - size * .4, x + .5, y + 1);
      ctx.quadraticCurveTo(x + 1, y - size * .75, x + size, y - size);
      ctx.stroke();
      if (i % 9 === 0) oval(ctx, x + 2, y - size - 2, 1.8, 1.8, "#fff5cb");
    }
    // Mirrored neighbors continue the same grass and lighting at the edge without duplicating flowers.
    const extended = document.createElement("canvas");
    extended.width = surface.width * 3;
    extended.height = surface.height * 3;
    const surround = extended.getContext("2d");
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 3; column++) {
        const flipX = column !== 1;
        const flipY = row !== 1;
        surround.setTransform(flipX ? -1 : 1, 0, 0, flipY ? -1 : 1,
          (column + Number(flipX)) * surface.width, (row + Number(flipY)) * surface.height);
        surround.drawImage(surface, 0, 0);
      }
    }
    return extended;
  }

  function drawFlower(ctx, site, nectar, pair) {
    const { x, y } = site;
    oval(ctx, x + 3, y + 24, 31, 8, "#5d743b28");
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#507948";
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 24);
    ctx.quadraticCurveTo(x + 5, y + 8, x, y);
    ctx.stroke();
    oval(ctx, x - 8, y + 16, 12, 4, "#719d58", .5);
    oval(ctx, x + 11, y + 11, 12, 4, "#608e51", -.52);
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      oval(ctx, x + 12 * dx, y + 12 * dy, 10, 7, pair[0], angle);
      oval(ctx, x + 15 * dx, y + 15 * dy, 6, 3, pair[1], angle);
    }
    oval(ctx, x, y, 7, 7, "#f3ce61");
    oval(ctx, x - 1.5, y - 2, 3, 2, "#fff1ad");
    for (let i = 0; i < 3; i++) {
      oval(ctx, x + 26 + i * 8, y - 16, 3, 3, nectar > i * 6 ? "#fff2a0" : "#52673f78");
    }
  }

  function drawBee(ctx, x, y, left, wings, cargo, water) {
    oval(ctx, x + 3, y + 15, 12, 4, "#353f292b");
    ctx.save();
    ctx.translate(x, y);
    if (left) ctx.scale(-1, 1);
    oval(ctx, -5, -8, 8, 4 + wings, "#f8ffffc9", -.65);
    oval(ctx, 3, -8, 8, 4 + wings, "#f8ffffe6", .6);
    oval(ctx, 0, 1, 12, 8, "#433620");
    oval(ctx, 0, 1, 10.8, 6.7, "#ffd466");
    oval(ctx, -5, 1, 2.1, 6.5, "#524029", -.14);
    oval(ctx, 1, 1, 2.2, 6.5, "#524029");
    oval(ctx, 7, 0, 1.8, 1.8, "#392b1f");
    oval(ctx, 9, 3, 2.3, 1.25, "#ea9761");
    if (cargo) oval(ctx, -2, 7, 4, 3, water ? "#72c8da" : "#e5942a");
    ctx.restore();
  }

  // GAME-034: where each surface bee is drawn this frame, shared by drawing, tapping and tracking.
  // The workers keep their colony IDs while they fly, so the same bee can be selected out here.
  function workers(state, fraction, time) {
    const marks = [];
    state.bees.forEach((bee, i) => {
      const gate = gateSide(bee, fraction);
      if (gate !== null) {
        marks.push({ id: bee.id, x: home.x, y: entryY, left: false, wings: 0, cargo: bee.cargo, water: false, alpha: gate, gate: true });
        return;
      }
      if (indoors.has(bee.phase)) return;
      // GAME-036: asleep indoors is not on the surface. Asleep out in the field: where its trip froze, still.
      const asleep = bee.phase === "sleep";
      if (asleep && !bee.sleep.outside) return;
      const pos = beePosition(bee, fraction);
      const y = pos.y + (entryY - home.y) * (1 - pos.progress);
      const sway = asleep ? 0 : 3.2 * Math.sin(time / 170 + i * 1.78);
      const wings = asleep ? 0 : 2.6 * Math.sin(time / 29 + i);
      if (!Number.isFinite(pos.x) || !Number.isFinite(y)) return;
      marks.push({ id: bee.id, x: pos.x, y: y + sway, left: pos.left, wings, cargo: bee.cargo, water: isWaterTarget(bee.target), asleep });
    });
    return marks;
  }

  function create(canvas) {
    const ctx = canvas.getContext("2d");
    const background = drawBackground();
    return (state, fraction, time, showWorkers) => {
      ctx.drawImage(background, -settings.width, -settings.height);
      for (let i = 0; i < 3; i++) {
        oval(ctx, home.x, 6 + i * 10, 7 - i, 1.7, "#5575449a");
      }
      // GAME-035: the hive's surface entrance, where bees go in and come out.
      ctx.save();
      ctx.fillStyle = "#3a2410";
      ctx.beginPath();
      ctx.arc(home.x, entryY, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#f6d58e";
      ctx.stroke();
      ctx.fillStyle = "#140a04";
      ctx.beginPath();
      ctx.arc(home.x, entryY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      flowerSites.forEach((site, i) => drawFlower(ctx, site, state.flowers[i].nectar, palette[i]));
      // GAME-031 R9: the water sites are part of the shared environment, drawn on every floor.
      for (const { x, y } of waterSites) {
        oval(ctx, x, y, 21, 9, "#83b1ae", -.16);
        oval(ctx, x - 5, y + 2, 11, 3, "#b5d8cc", -.16);
        oval(ctx, x + 5, y - 2, 5, 3, "#818e76", -.26);
      }
      // Foraging bees belong to the surface only.
      if (!showWorkers) return [];
      const marks = workers(state, fraction, time);
      for (const mark of marks) {
        ctx.save();
        ctx.globalAlpha = mark.alpha ?? 1;
        drawBee(ctx, mark.x, mark.y, mark.left, mark.wings, mark.cargo, mark.water);
        if (mark.asleep) {
          ctx.fillStyle = "#3f4a2c";
          ctx.font = "bold 10px sans-serif";
          ctx.fillText("Zz", mark.x + 9, mark.y - 12);
        }
        ctx.restore();
      }
      return marks;
    };
  }

  globalThis.Meadow = Object.freeze({ create, workers, entryY });
})();
