// The only bridge between the window and the rest of the app.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hub', {
    call: (name, value) => ipcRenderer.invoke('hub', name, value),
    onStatus: (fn) => ipcRenderer.on('status', (_, s) => fn(s)),
    onGo: (fn) => ipcRenderer.on('go', (_, page) => fn(page)),
});
