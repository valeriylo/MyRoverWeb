// Original service, control and single-byte commands stay compatible with MaxiEnergy.
const uuid = (type, number) =>
  `0000${type}-${String(number).padStart(4, '0')}-1000-8000-00805f9b34fb`;

export async function findRovers() {
  if (!navigator.bluetooth?.requestDevice) {
    throw new Error('Откройте страницу в Bluefy или браузере с Web Bluetooth.');
  }
  return navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'Rover Toy ' }, { name: 'Yandex Delivery Robot' }],
    optionalServices: Array.from({ length: 1000 }, (_, i) => uuid('170d', i)),
  });
}

async function sendValue(characteristic, bytes) {
  const value = new Uint8Array(bytes);
  if (characteristic.properties.write) {
    if (characteristic.writeValueWithResponse) {
      return characteristic.writeValueWithResponse(value);
    }
    return characteristic.writeValue(value);
  }
  if (characteristic.properties.writeWithoutResponse) {
    return characteristic.writeValueWithoutResponse(value);
  }
  throw new Error('Ровер не принимает команды.');
}

async function write(characteristic, bytes) {
  let timer;
  try {
    return await Promise.race([
      sendValue(characteristic, bytes),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Ровер не отвечает.')), 1200);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readProtocol(characteristic) {
  if (!characteristic?.readValue) return 0;
  try {
    const view = await characteristic.readValue();
    if (view.byteLength !== 5) return 0;
    const version = String.fromCharCode(...Array.from({ length: 5 }, (_, i) => view.getUint8(i)));
    if (version === 'RV3:2') return 2;
    return version === 'RV3:1' ? 1 : 0;
  } catch {
    return 0;
  }
}

export async function connectToRover(device) {
  const number = device.name === 'Yandex Delivery Robot'
    ? '0' : /^Rover Toy (\d{1,3})$/.exec(device.name)?.[1];
  if (!number) throw new Error('Неизвестная модель ровера.');
  try {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(uuid('170d', number));
    const channels = await service.getCharacteristics();
    const find = type => channels.find(c => c.uuid.toLowerCase() === uuid(type, number));
    const characteristic = find('2a60');
    if (!characteristic) throw new Error('Канал управления не найден.');
    await write(characteristic, [0]);
    // A phone may cache the old service. New firmware also returns its
    // version on a read of the original control characteristic after STOP.
    const protocol = await readProtocol(find('2a61')) || await readProtocol(characteristic);
    const supportsSpeed = protocol > 0;
    if (supportsSpeed) await write(characteristic, [0x10]);
    await write(characteristic, [6]);
    return { device, characteristic, supportsSpeed, supportsHazard: protocol === 2 };
  } catch (error) {
    if (device.gatt?.connected) device.gatt.disconnect();
    throw error;
  }
}

export function createController({ characteristic, supportsSpeed, supportsHazard }, onError) {
  let closed = false;
  let timer;
  let hold = null;
  let tail = Promise.resolve();

  function release() {
    clearInterval(timer);
    hold = null;
  }

  // GATT allows one write at a time. Dropping stale motion on release
  // prevents a queued repeat from restarting the rover after STOP.
  function send(bytes, owner = null) {
    const job = tail.then(async () => {
      if ((closed && bytes[0] !== 0) || (owner && owner !== hold)) return false;
      try {
        await write(characteristic, bytes);
        return true;
      } catch (error) {
        if (!closed) {
          release();
          closed = true;
          // The original firmware has no watchdog. Try STOP before disconnecting.
          try { await write(characteristic, [0]); } catch { /* link lost */ }
          onError(error);
        }
        return false;
      }
    });
    tail = job;
    return job;
  }

  function stop() {
    release();
    return send([0]);
  }

  function start(direction) {
    if (closed || hold || ![1, 2, 4, 5].includes(direction)) return;
    const current = { pending: false };
    hold = current;
    const repeat = () => {
      if (current !== hold || current.pending) return;
      current.pending = true;
      send(supportsSpeed ? [direction, 0xa5] : [direction], current)
        .then(() => { current.pending = false; });
    };
    repeat();
    if (supportsSpeed) timer = setInterval(repeat, 160);
  }

  return {
    start,
    stop,
    setSpeed(index) {
      if (!hold && supportsSpeed && [0, 1, 2].includes(index)) send([0x10 + index]);
    },
    setLight(on) { send([on ? 3 : 6]); },
    setHazard(on) { if (supportsHazard) send([on ? 0x20 : 0x21]); },
    setHoliday(on) { if (supportsHazard) send([on ? 0x22 : 0x21]); },
    dispose() {
      if (closed) return;
      if (hold) stop();
      closed = true;
    },
  };
}
