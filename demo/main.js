import schema from "../migrations/0001_init.sql";
import { start } from "../public/app.js";
import { connectConsole } from "./console.js";
import { DEMO_TOKEN, startDemo } from "./engine.js";

const STORAGE_KEY = "task-planner-demo";

/* global initSqlJs -- defined by vendor/sql-wasm.js, loaded before this module */
const SQL = await initSqlJs({ locateFile: (file) => `vendor/${file}` });
const send = startDemo({ SQL, schema, saved: load(), save });
const planner = start({ send, token: DEMO_TOKEN });
connectConsole({ send, token: DEMO_TOKEN, onChange: planner.refresh });

document.getElementById("demo-reset").onclick = () => {
  localStorage.removeItem(STORAGE_KEY);
  location.reload();
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return saved && { ...saved, database: fromBase64(saved.database) };
  } catch {
    return null; // unreadable state from an older version of the demo: start a fresh week
  }
}

function save(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...state, database: toBase64(state.database) }),
    );
  } catch {
    // Storage is full or disabled. The demo still works; it just starts over on reload.
  }
}

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text) {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}
