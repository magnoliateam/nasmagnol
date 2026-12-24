const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('aksesDesktop', { cekUpdate: () => ipcRenderer.invoke('cek-update'), update: () => ipcRenderer.invoke('update'), buka: p => ipcRenderer.invoke('buka', String(p)), salin: (p, otomatis) => ipcRenderer.invoke('salin', p.map(String), !!otomatis), kabar: f => ipcRenderer.on('kabar', (_, k) => f(k)) });
