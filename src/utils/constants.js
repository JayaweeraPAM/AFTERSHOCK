// Global tuning constants.

const blocks = 10; // city blocks per side
const blockSize = 64; // block footprint incl. sidewalk
const roadWidth = 14; // 2 lanes each direction
const sidewalk = 4;
const cell = blockSize + roadWidth;
const size = blocks * cell + roadWidth;

export const CITY = {
  blocks,
  blockSize,
  roadWidth,
  sidewalk,
  laneWidth: 3.5,
  cell,
  size,
  origin: -size / 2,
  curbHeight: 0.15,
};

// cannon-es collision filter groups (bit flags)
export const GROUPS = {
  STATIC: 1,
  PLAYER: 2,
  VEHICLE: 4,
  NPC: 8,
};

export const TIME = {
  startHour: 16.5,
  dayLengthSeconds: 720, // real seconds per in-game day
};
