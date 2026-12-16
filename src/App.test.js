import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App';
import { connectToRover, createController } from './bluetooth';

const uuid = part => `0000${part}-0018-1000-8000-00805f9b34fb`;
const button = name => screen.getByRole('button', { name });

function fixture(mode = 'new') {
  const sent = [];
  const protocol = async () => new DataView(Uint8Array.from([82, 86, 51, 58, 49]).buffer);
  const characteristic = {
    uuid: uuid('2a60'), properties: { write: true },
    writeValue: jest.fn(async value => { sent.push([...value]); }),
    readValue: mode === 'cached' ? protocol : async () => new DataView(new ArrayBuffer(1)),
  };
  const channels = [characteristic];
  if (mode === 'new') channels.push({ uuid: uuid('2a61'), readValue: protocol });
  const getPrimaryService = jest.fn(async () => ({ getCharacteristics: async () => channels }));
  const device = Object.assign(new EventTarget(), {
    name: 'Rover Toy 018',
    gatt: { connected: true, connect: async () => ({ getPrimaryService }), disconnect: jest.fn() },
  });
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true, value: { requestDevice: async () => device },
  });
  return { device, sent, getPrimaryService, characteristic, supportsSpeed: mode !== 'legacy' };
}

test('connects at normal speed, switches all modes and stops on release before disconnecting', async () => {
  const { sent, device, getPrimaryService } = fixture();
  render(<React.StrictMode><App /></React.StrictMode>);
  fireEvent.click(button('Найти ровер'));
  await screen.findByText('Rover Toy 018');
  expect(getPrimaryService).toHaveBeenCalledWith(uuid('170d'));
  expect(sent).toEqual([[0], [16], [6]]);
  expect(button('Обычный')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Быстрый'));
  fireEvent.click(button('Спорт'));
  fireEvent.click(button('Обычный'));
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.pointerDown(button('Вперёд'));
  expect(button('Спорт')).toBeDisabled();
  await waitFor(() => expect(sent.slice(3, 8)).toEqual([[17], [18], [16], [3], [4, 165]]));
  fireEvent.pointerUp(window);
  await waitFor(() => expect(sent[sent.length - 1]).toEqual([0]));
  fireEvent.click(button('Отключиться'));
  await waitFor(() => expect(device.gatt.disconnect).toHaveBeenCalledTimes(1));
  expect(sent.slice(-2)).toEqual([[0], [0]]);
});

test('reads the version via the old control UUID if the phone cached the service', async () => {
  const { device } = fixture('cached');
  const link = await connectToRover(device);
  expect(link.supportsSpeed).toBe(true);
});

test('legacy devices see no speed commands or repeats', async () => {
  const { device, sent } = fixture('legacy');
  const link = await connectToRover(device);
  expect(link.supportsSpeed).toBe(false);
  const driver = createController(link, jest.fn());
  driver.setSpeed(2);
  driver.start(2);
  await waitFor(() => expect(sent).toEqual([[0], [6], [2]]));
  await driver.stop();
  driver.dispose();
  expect(sent).toEqual([[0], [6], [2], [0]]);
});

test('sends a heartbeat only while held and never drops a pending STOP on dispose', async () => {
  jest.useFakeTimers();
  try {
    const rover = fixture();
    const driver = createController(rover, jest.fn());
    driver.start(5);
    const flush = async () => { for (let i = 0; i < 12; ++i) await Promise.resolve(); };
    await flush();
    jest.advanceTimersByTime(160);
    await flush();
    const stopped = driver.stop();
    driver.dispose();
    await stopped;
    jest.advanceTimersByTime(1000);
    await flush();
    expect(rover.sent).toEqual([[5, 165], [5, 165], [0]]);
  } finally {
    jest.useRealTimers();
  }
});

test('drops stale movement behind an in-flight operation and sends STOP next', async () => {
  const rover = fixture();
  let unblock;
  rover.characteristic.writeValue.mockImplementationOnce(() => new Promise(resolve => { unblock = resolve; }));
  const driver = createController(rover, jest.fn());
  driver.setSpeed(1);
  await Promise.resolve();
  driver.start(4);
  const stopped = driver.stop();
  unblock();
  await stopped;
  expect(rover.sent).toEqual([[0]]);
  driver.dispose();
});

test('a failed movement write tries STOP and cancels all future motion', async () => {
  const rover = fixture();
  const onError = jest.fn();
  rover.characteristic.writeValue.mockRejectedValueOnce(new Error('radio'));
  const driver = createController(rover, onError);
  driver.start(1);
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  driver.start(4);
  expect(rover.sent).toEqual([[0]]);
  driver.dispose();
});
