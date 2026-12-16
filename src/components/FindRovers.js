import React, { useCallback, useState } from 'react';
import { connectToRover, findRovers } from '../bluetooth';
import RoverControl from './RoverControl';

function RoverDrawing() {
  return (
    <svg className="rover-art" viewBox="0 0 330 220" aria-hidden="true">
      <defs>
        <linearGradient id="visor" x2=".6" y2="1">
          <stop stopColor="#46484e" />
          <stop offset="1" stopColor="#141519" />
        </linearGradient>
        <linearGradient id="side" x2="1" y2=".3">
          <stop stopColor="#d9d9d5" />
          <stop offset="1" stopColor="#f6f6f4" />
        </linearGradient>
        <g id="tyre" transform="skewY(-15)">
          <rect x="-22" y="-20" width="39" height="39" rx="17" fill="#16171a" />
          <ellipse rx="17" ry="20" fill="#37393f" />
          <ellipse rx="12" ry="14.5" fill="#202126" />
          <ellipse rx="8.5" ry="10" fill="#e1e1de" />
          <ellipse rx="4" ry="5" fill="#393a40" />
        </g>
      </defs>
      <circle cx="165" cy="107" r="99" fill="#fff1b9" />
      <g fill="none" stroke="#dfba45" strokeWidth="3" strokeLinecap="round">
        <path d="M52 81h25m-17 10h8m198 52h23m-18 9h6" />
      </g>
      <ellipse cx="163" cy="187" rx="113" ry="12" fill="#17181b" opacity=".08" />
      <path d="M77 146l69 31 106-35-8-28-160 13Z" fill="#17181b" />
      <use href="#tyre" x="100" y="156" />
      <path d="M75 120l178-24 1 43-113 39-68-26Z" fill="#292b2f" />
      <path d="M104 83q0-7 7-9l77-24q8-2 16 1l45 14q8 3 8 10v47l-96 34-57-23Z" fill="url(#side)" />
      <path d="M104 84q-1-7 9-10l76-24q7-2 14 0l48 16q8 3 0 6l-81 27q-7 3-15 0Z" fill="#fff" />
      <path d="M162 109l95-32v5l-95 32Z" fill="#c6c7c4" />
      <path d="M212 61V21" stroke="#2d2e31" strokeWidth="3" strokeLinecap="round" />
      <path d="M213 21l32 6-32 11Z" fill="#f65138" />
      <path d="M206 62q0-5 6-5t6 5q-6 4-12 0Z" fill="#26272a" />
      <path d="M71 114q0-7 8-10l23-8q7-2 14 1l39 14q7 2 7 9v29l-21 17-70-23Z" fill="#393b41" />
      <path d="M74 107l63 23q6 2 11-1l14-5v26l-24 13-70-24v-25q0-9 6-7Z" fill="url(#visor)" />
      <path d="M87 122v9m32 3v9" stroke="white" strokeWidth="6" strokeLinecap="round" />
      <path d="M65 141q0-4 5-2l67 24v16l-67-24q-5-2-5-7Z" fill="#ffce27" />
      <path d="M137 163l122-43v12q0 4-5 6l-117 41Z" fill="#e7ac1c" />
      <path d="M194 112l8-3-6 15-8 3Zm13-5 8-3-6 15-8 3Z" fill="#36373b" />
      <use href="#tyre" x="157" y="175" />
      <use href="#tyre" x="201" y="160" />
      <use href="#tyre" x="245" y="145" />
    </svg>
  );
}

function BrowserHint() {
  const [copied, setCopied] = useState(false);
  // Telegram may include private launch parameters. Only copy the page URL.
  const url = window.location.origin + window.location.pathname;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      document.getElementById('remote-url').select();
    }
  }
  return (
    <>
      <p className="hint">Здесь нет доступа к Bluetooth. Скопируйте ссылку и откройте её в Bluefy на iPhone или в Chrome на Android и компьютере.</p>
      <input className="remote-url" id="remote-url" aria-label="Ссылка на пульт" readOnly
        value={url} onFocus={event => event.target.select()} />
      <button className="connect" onClick={copy} aria-live="polite">
        {copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}
      </button>
    </>
  );
}

export default function FindRovers() {
  const [rover, setRover] = useState(null);
  const [lastDevice, setLastDevice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const supported = Boolean(navigator.bluetooth?.requestDevice);

  const onClose = useCallback((message = '') => {
    setRover(null);
    setNotice(message);
  }, []);

  async function connect(previous) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    let device;
    try {
      device = previous || await findRovers();
      setLastDevice(device);
      const connection = await connectToRover(device);
      if (!device.gatt.connected) throw new Error('Disconnected');
      setRover(connection);
    } catch (error) {
      if (device?.gatt?.connected) device.gatt.disconnect();
      if (device || error.name !== 'NotFoundError') {
        setNotice('Не удалось подключиться. Проверьте Bluetooth и убедитесь, что ровер свободен.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (rover) return <RoverControl rover={rover} onClose={onClose} />;

  return (
    <section className="pair">
      <RoverDrawing />
      <h1>Пульт ровера</h1>
      {!supported ? <BrowserHint /> : <>
        <p className="hint">Включите ровер и выберите его в списке устройств Bluetooth.</p>
        {notice && <p className="notice" role="alert">{notice}</p>}
        <button className="connect" disabled={busy} onClick={() => connect(lastDevice)}>
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m5.5 6 13 11-6.5 5V2l6.5 5-13 11" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>
          {busy ? 'Подключение…' : lastDevice ? 'Подключить ' + lastDevice.name : 'Найти ровер'}
        </button>
        {lastDevice && (
          <button className="pick-another" disabled={busy} onClick={() => connect()}>
            Найти другой ровер
          </button>
        )}
      </>}
    </section>
  );
}
