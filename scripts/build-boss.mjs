/**
 * Builds the boss (the Parasite) in the format build-zombie.mjs describes:
 *
 *   public/models/zombie-boss.json + .bin   simplified mesh + baked animation texture
 *
 * It comes rigged (Mixamo bones) with four unnamed clips: a long idle with a roar in the middle,
 * a walk, a heavy swing and a run. Falling down it doesn't have: those come from the zombies the
 * game used before (scripts/zombie-moves), carried over bone by bone (see build-people.mjs).
 *
 *   node scripts/build-boss.mjs assets/models/characters/parasite_zombie.glb
 *
 * (Texture: its colour map, as public/textures/zombie-boss.webp.)
 */
import {
    cut, lasting, leaning, loadRigged, mirrored, mixamo, oldMoves, onTheSpot, ownMove, striding, swaying, womanBody, write,
} from './build-people.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/build-boss.mjs <parasite_zombie.glb>'); process.exit(1); }

/** Its clips, in the order the file has them. */
const CLIP = { idle: 0, walk: 1, swing: 2, run: 3 };
const rig = async (i) => loadRigged(file, mixamo, i, { face: true }); // made facing away and to one side
const idleRig = await rig(CLIP.idle);
const [still, walk, swing, run] = [ownMove(idleRig), ...await Promise.all([CLIP.walk, CLIP.swing, CLIP.run].map(async (i) => ownMove(await rig(i))))];

// The long idle: standing (before and after) and, from 4.7 s to 9 s, a roar with both arms up.
const idle = onTheSpot(cut(still, 0.2, 4.6, 0.5), true), idle2 = onTheSpot(cut(still, 9.4, 14.1, 0.5), true);
const roar = onTheSpot(cut(still, 4.7, 9.1, 0), true);
// Its own walk and run come stiff, the body carried like a plank: hunched further over, and swaying and
// twisting in step (see swaying), they get some weight. The run takes longer strides, so the game plays it
// near its own speed for a charge instead of spinning the legs (that looked like a cartoon).
const plod = swaying(leaning(onTheSpot(walk), 9), 6, 10); plod.frames.pop(); // the last frame is the first one again
const charge = swaying(leaning(striding(onTheSpot(run), 1.45), 16), 7, 14); charge.frames.pop();
// Both walk on the spot already: their speed comes from the feet (see write), not from a drift of the hips.
plod.travel = charge.travel = 0;
// The swing is one blow, from a step: played on the spot it's both the claw and the slam.
const blow = onTheSpot(swing, true);
const { runner, walker } = { runner: oldMoves.runner(), walker: oldMoves.walker() };
const heavy = (move) => lasting(move, move.duration * 1.35); // a big body goes down slower

const body = womanBody(idleRig, { parasiteZombie_diffuse: 7000 }, { parasiteZombie_diffuse: [0, 0, 1, 1] });
write('zombie-boss', body, 2.9, [
    ['idle', idle, true], ['idle', idle2, true],
    ['walk', plod, true], ['walk', mirrored(plod), true],
    ['run', plod, true],
    ['sprint', charge, true],
    ['attack', blow, false],
    ['roar', roar, false],
    ['fallBack', heavy(runner.fallBack), false], ['fallForward', heavy(walker.fallForward), false],
]);
