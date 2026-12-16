import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createController } from '../bluetooth';

const speeds = ['Обычный', 'Быстрый', 'Спорт'];
const arrows = [
  { name: 'Вперёд', command: 0x04, rotation: 0, area: 'up' },
  { name: 'Влево', command: 0x02, rotation: -90, area: 'left' },
  { name: 'Вправо', command: 0x01, rotation: 90, area: 'right' },
  { name: 'Назад', command: 0x05, rotation: 180, area: 'down' },
];
const lightModes = [
  { id: 'steady', name: 'Фары', path: 'M14 6C30 6 30 22 14 22Q10 14 14 6ZM3 8h5m-6 6h5m-4 6h5' },
  { id: 'hazard', name: 'Аварийка', path: 'M14 3 26 24H2ZM14 11l4.5 8h-9Z' },
  { id: 'holiday', name: 'Новогодний', path: 'M14 2 7 11h3.5L5 17.5h4L3.5 23h21L19 17.5h4L17.5 11H21ZM14 23v3' },
];

export default function RoverControl({ rover, onClose }) {
  const { device, supportsSpeed, supportsHazard } = rover;
  const controller = useRef(null);
  const held = useRef(null);
  const [direction, setDirection] = useState(null);
  const [speed, setSpeed] = useState(0);
  const [light, setLight] = useState(false);
  const [effect, setEffect] = useState(null);
  const [closing, setClosing] = useState(false);

  const stop = useCallback(() => {
    held.current = null;
    setDirection(null);
    return controller.current?.stop();
  }, []);

  const finish = useCallback(message => {
    if (!controller.current) return;
    controller.current = null;
    held.current = null;
    onClose(message);
    if (device.gatt.connected) device.gatt.disconnect();
  }, [device, onClose]);

  useEffect(() => {
    const driver = createController(rover, () => {
      if (controller.current === driver) finish('Команда не прошла. Проверьте ровер и подключитесь снова.');
    });
    controller.current = driver;
    const disconnected = () => finish('Связь с ровером прервана.');
    const cancel = () => {
      if (held.current) stop();
    };
    const release = event => {
      const active = held.current;
      if (!active) return;
      if (event.type === 'keyup'
        ? active.key === event.key
        : !active.key && active.pointerId === event.pointerId) stop();
    };

    device.addEventListener('gattserverdisconnected', disconnected);
    if (!device.gatt.connected) disconnected();
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      device.removeEventListener('gattserverdisconnected', disconnected);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', cancel);
      if (held.current) driver.stop();
      held.current = null;
      controller.current = null;
      driver.dispose();
    };
  }, [device, finish, rover, stop]);

  async function disconnect() {
    setClosing(true);
    if (await stop()) finish();
  }

  function start(event, command) {
    if (event.type === 'keydown' && event.key !== ' ' && event.key !== 'Enter') return;
    if (event.isPrimary === false || event.button > 0) return;
    event.preventDefault();
    if (event.repeat || held.current || closing || document.hidden || !controller.current) return;
    if (event.type === 'pointerdown') {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    held.current = { pointerId: event.pointerId, key: event.key, target: event.currentTarget };
    setDirection(command);
    controller.current.start(command);
  }

  // Touch capture keeps the press on its original element even after sliding off.
  function checkPointer(event) {
    const active = held.current;
    if (!active || active.key || active.pointerId !== event.pointerId) return;
    const { left, right, top, bottom } = active.target.getBoundingClientRect();
    if (event.type !== 'pointermove' || event.buttons === 0
      || event.clientX < left || event.clientX > right
      || event.clientY < top || event.clientY > bottom) stop();
  }

  const busy = Boolean(direction) || closing;
  // Keep the steady light setting while the firmware pulses the shared LEDs.
  const activeLight = effect || (light ? 'steady' : null);
  function toggleLight(id) {
    if (held.current || !controller.current) return;
    const on = activeLight !== id;
    if (id === 'steady') {
      controller.current.setLight(on);
      setLight(on);
      setEffect(null);
    } else {
      if (id === 'hazard') controller.current.setHazard(on);
      else controller.current.setHoliday(on);
      setEffect(on ? id : null);
    }
  }

  return (
    <section className="remote">
      <header className="device">
        <div className="rover-face" aria-hidden="true" />
        <div className="device-info">
          <h1>{device.name}</h1>
          <p role="status">{closing ? 'Отключение…' : 'Подключён'}</p>
        </div>
        <button className="exit" aria-label="Отключиться" disabled={busy} onClick={disconnect}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M12 2v9m5-6a9 9 0 1 1-10 0" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="speeds" role="group" aria-label="Скорость">
        <h2>Скорость</h2>
        <div className="selector">
          {speeds.map((label, index) => (
            <button key={label} aria-pressed={speed === index}
              disabled={busy || (!supportsSpeed && index !== 0)}
              onClick={() => {
                if (held.current || !controller.current || speed === index) return;
                controller.current.setSpeed(index);
                setSpeed(index);
              }}>
              <svg width="29" height="12" viewBox="0 0 29 12" aria-hidden="true">
                {[0, 1, 2].map(n => (
                  <path key={n} d="M5 0h6L6 12H0z" transform={`translate(${9 * n} 0)`}
                    fill="currentColor" opacity={n <= index ? 1 : 0.18} />
                ))}
              </svg>
              {label}
            </button>
          ))}
        </div>
        {!supportsSpeed && <p className="legacy">Для смены скорости обновите прошивку ровера.</p>}
      </div>

      <div className="drive">
        <div className="pad" role="group" aria-label="Движение" onContextMenu={event => event.preventDefault()}>
          {arrows.map(({ name, command, rotation, area }) => (
            <button key={name} className="arrow" style={{ gridArea: area }}
              aria-label={name} aria-pressed={direction === command} disabled={closing}
              onPointerDown={event => start(event, command)}
              onPointerMove={checkPointer} onPointerLeave={checkPointer}
              onLostPointerCapture={checkPointer}
              onKeyDown={event => start(event, command)}
              onBlur={event => { if (held.current?.target === event.currentTarget) stop(); }}>
              <svg viewBox="0 0 36 36" aria-hidden="true">
                <path d="M18 30V6m-11 11L18 6l11 11" transform={`rotate(${rotation} 18 18)`}
                  fill="none" stroke="currentColor" strokeWidth="3.8"
                  strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ))}
          <button className="stop" aria-label="Стоп" disabled={closing}
            onPointerDown={stop} onClick={event => { if (event.detail === 0) stop(); }}>
            Стоп
          </button>
        </div>
        <p className="hint">Удерживайте стрелку для движения</p>
      </div>

      <div className={supportsHazard ? 'lights' : undefined} role="group" aria-label="Свет">
        {(supportsHazard ? lightModes : lightModes.slice(0, 1)).map(({ id, name, path }) => (
          <button key={id} className={`headlights ${id}`} role="switch"
            aria-checked={activeLight === id} disabled={busy} onClick={() => toggleLight(id)}>
            <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
              <path d={path} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
                strokeLinejoin="round" fill="none" />
            </svg>
            {name}
            {!supportsHazard && <span className="toggle" aria-hidden="true" />}
          </button>
        ))}
      </div>
    </section>
  );
}
