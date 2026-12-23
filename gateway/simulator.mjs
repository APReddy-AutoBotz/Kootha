// A pretend Teltonika FMC130. It speaks the device's own language (Codec 8 over
// TCP), so it tests the whole way: Traccar, the bridge, Kootha and the map.
//
//   node simulator.mjs <server> <port> <imei> [minutes]
//
// It drives a loop in the middle of Ongole. Use an IMEI that is registered for a
// test vehicle, never one of a real van that is working.

import { connect } from "node:net";
import { pathToFileURL } from "node:url";

function crc16(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

/** One Codec 8 packet. Each record: { at, lat, lng, speedKmh, heading, satellites, ignition, loudspeaker, batteryPercent, powerVolts } */
export function encodeRecords(records) {
  const parts = [Buffer.from([0x08, records.length])];
  for (const record of records) {
    const head = Buffer.alloc(24);
    head.writeBigUInt64BE(BigInt(record.at), 0);
    head.writeUInt8(1, 8);
    head.writeInt32BE(Math.round(record.lng * 1e7), 9);
    head.writeInt32BE(Math.round(record.lat * 1e7), 13);
    head.writeInt16BE(record.altitude ?? 12, 17);
    head.writeUInt16BE(Math.round(record.heading ?? 0), 19);
    head.writeUInt8(record.satellites ?? 11, 21);
    head.writeUInt16BE(Math.round(record.speedKmh ?? 0), 22);
    // Readings: digital input 1 (1), ignition (239), battery percent (113), supply voltage in millivolts (66).
    const oneByte = Buffer.from([3, 1, record.loudspeaker ? 1 : 0, 239, record.ignition === false ? 0 : 1, 113, record.batteryPercent ?? 96]);
    const twoBytes = Buffer.alloc(4);
    twoBytes.writeUInt8(1, 0);
    twoBytes.writeUInt8(66, 1);
    twoBytes.writeUInt16BE(Math.round((record.powerVolts ?? 13.6) * 1000), 2);
    parts.push(head, Buffer.from([0, 4]), oneByte, twoBytes, Buffer.from([0, 0]));
  }
  parts.push(Buffer.from([records.length]));
  const data = Buffer.concat(parts);
  const packet = Buffer.alloc(8 + data.length + 4);
  packet.writeUInt32BE(data.length, 4);
  data.copy(packet, 8);
  packet.writeUInt32BE(crc16(data), 8 + data.length);
  return packet;
}

/** Signs in with the IMEI and returns a function that sends records and waits for the server's receipt. */
export async function openDevice(host, port, imei) {
  const socket = connect({ host, port });
  let waiting = null;
  let received = Buffer.alloc(0);
  const settle = () => { if (waiting && received.length >= waiting.size) { const { size, resolve } = waiting; waiting = null; const answer = received.subarray(0, size); received = received.subarray(size); resolve(answer); } };
  socket.on("data", (chunk) => { received = Buffer.concat([received, chunk]); settle(); });
  const read = (size) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The server did not answer the device")), 10000);
    waiting = { size, resolve: (answer) => { clearTimeout(timer); resolve(answer); } };
    socket.once("close", () => { clearTimeout(timer); reject(new Error("The server closed the connection")); });
    settle();
  });
  await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
  socket.on("error", () => {});
  const name = Buffer.from(imei, "ascii");
  const hello = Buffer.alloc(2 + name.length);
  hello.writeUInt16BE(name.length, 0);
  name.copy(hello, 2);
  socket.write(hello);
  if ((await read(1))[0] !== 1) throw new Error("The server refused this IMEI");
  return {
    async send(records) {
      socket.write(encodeRecords(records));
      const count = (await read(4)).readUInt32BE(0);
      if (count !== records.length) throw new Error("The server took " + count + " of " + records.length + " records");
    },
    close: () => socket.end(),
  };
}

// Trunk Road and Bandlamitta circle road in Ongole, roughly.
const LOOP = [[15.50593, 80.04997], [15.5071, 80.04949], [15.50817, 80.04895], [15.50856, 80.048], [15.5089, 80.0473], [15.50762, 80.04712], [15.50622, 80.04698], [15.5064, 80.04836]];

/** Where the van is after so many metres along the loop. */
export function alongLoop(metres) {
  const legs = LOOP.map((from, index) => {
    const to = LOOP[(index + 1) % LOOP.length];
    const north = (to[0] - from[0]) * 111320;
    const east = (to[1] - from[1]) * 111320 * Math.cos((from[0] * Math.PI) / 180);
    return { from, to, length: Math.hypot(north, east), heading: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360 };
  });
  let left = metres % legs.reduce((total, leg) => total + leg.length, 0);
  for (const leg of legs) {
    if (left <= leg.length) {
      const part = left / leg.length;
      return { lat: leg.from[0] + (leg.to[0] - leg.from[0]) * part, lng: leg.from[1] + (leg.to[1] - leg.from[1]) * part, heading: leg.heading };
    }
    left -= leg.length;
  }
  return { lat: LOOP[0][0], lng: LOOP[0][1], heading: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [host, port, imei, minutes = "10"] = process.argv.slice(2);
  if (!host || !Number(port) || !/^\d{15}$/.test(imei ?? "")) {
    console.error("Use: node simulator.mjs <server> <port> <15-digit imei> [minutes]");
    process.exit(2);
  }
  // Like a real device, keep trying until the server is there.
  let device;
  for (let attempt = 1; !device; attempt += 1) {
    try { device = await openDevice(host, Number(port), imei); } catch (error) {
      if (attempt === 20) { console.error(error.message); process.exit(1); }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  const every = 10;
  const speedKmh = 18;
  for (let seconds = 0; seconds <= Number(minutes) * 60; seconds += every) {
    await device.send([{ at: Date.now(), ...alongLoop((speedKmh / 3.6) * seconds), speedKmh, loudspeaker: true }]);
    console.log("sent " + (seconds / every + 1));
    await new Promise((resolve) => setTimeout(resolve, every * 1000));
  }
  device.close();
}
