import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_VERSION, createStorageConfig } from './appMeta.ts';

test('APP_VERSION defaults to 0.16.2 outside Vite build', () => {
  assert.equal(APP_VERSION, '0.16.2');
});

test('createStorageConfig returns unified evoslab_v01_db and v0.1-v0.11 storage keys without pro prefix', () => {
  const cfgV1 = createStorageConfig('0.1');
  const cfgV2 = createStorageConfig('0.2.0');
  const cfgV3 = createStorageConfig('0.3.0');
  const cfgV4 = createStorageConfig('0.4.0');
  const cfgV5 = createStorageConfig('0.5.0');
  const cfgV6 = createStorageConfig('0.6.0');
  const cfgV7 = createStorageConfig('0.7.0');
  const cfgV8 = createStorageConfig('0.8.0');
  const cfgV9 = createStorageConfig('0.9.0');
  const cfgV10 = createStorageConfig('0.10.0');
  const cfgV11 = createStorageConfig('0.11.0');

  assert.equal(cfgV1.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV1.workspacePrefsStorageKey, 'evoslab:v0.1:workspace-prefs');
  assert.equal(cfgV1.metaArchiveStorageKey, 'evoslab:v0.1:meta-archive');
  assert.equal(cfgV1.workspaceSlotsStorageKey, 'evoslab:v0.1:saved-slots');
  assert.equal(cfgV1.metaArchiveStorageKey.includes(':pro:'), false);

  assert.equal(cfgV2.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV2.workspacePrefsStorageKey, 'evoslab:v0.2:workspace-prefs');
  assert.equal(cfgV2.metaArchiveStorageKey, 'evoslab:v0.2:meta-archive');
  assert.equal(cfgV2.workspaceSlotsStorageKey, 'evoslab:v0.2:saved-slots');

  assert.equal(cfgV3.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV3.workspacePrefsStorageKey, 'evoslab:v0.3:workspace-prefs');
  assert.equal(cfgV3.metaArchiveStorageKey, 'evoslab:v0.3:meta-archive');
  assert.equal(cfgV3.workspaceSlotsStorageKey, 'evoslab:v0.3:saved-slots');

  assert.equal(cfgV4.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV4.workspacePrefsStorageKey, 'evoslab:v0.4:workspace-prefs');
  assert.equal(cfgV4.metaArchiveStorageKey, 'evoslab:v0.4:meta-archive');
  assert.equal(cfgV4.workspaceSlotsStorageKey, 'evoslab:v0.4:saved-slots');

  assert.equal(cfgV5.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV5.workspacePrefsStorageKey, 'evoslab:v0.5:workspace-prefs');
  assert.equal(cfgV5.metaArchiveStorageKey, 'evoslab:v0.5:meta-archive');
  assert.equal(cfgV5.workspaceSlotsStorageKey, 'evoslab:v0.5:saved-slots');

  assert.equal(cfgV6.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV6.workspacePrefsStorageKey, 'evoslab:v0.6:workspace-prefs');
  assert.equal(cfgV6.metaArchiveStorageKey, 'evoslab:v0.6:meta-archive');
  assert.equal(cfgV6.workspaceSlotsStorageKey, 'evoslab:v0.6:saved-slots');

  assert.equal(cfgV7.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV7.workspacePrefsStorageKey, 'evoslab:v0.7:workspace-prefs');
  assert.equal(cfgV7.metaArchiveStorageKey, 'evoslab:v0.7:meta-archive');
  assert.equal(cfgV7.workspaceSlotsStorageKey, 'evoslab:v0.7:saved-slots');

  assert.equal(cfgV8.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV8.workspacePrefsStorageKey, 'evoslab:v0.8:workspace-prefs');
  assert.equal(cfgV8.metaArchiveStorageKey, 'evoslab:v0.8:meta-archive');
  assert.equal(cfgV8.workspaceSlotsStorageKey, 'evoslab:v0.8:saved-slots');

  assert.equal(cfgV9.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV9.workspacePrefsStorageKey, 'evoslab:v0.9:workspace-prefs');
  assert.equal(cfgV9.metaArchiveStorageKey, 'evoslab:v0.9:meta-archive');
  assert.equal(cfgV9.workspaceSlotsStorageKey, 'evoslab:v0.9:saved-slots');

  assert.equal(cfgV10.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV10.workspacePrefsStorageKey, 'evoslab:v0.10:workspace-prefs');
  assert.equal(cfgV10.metaArchiveStorageKey, 'evoslab:v0.10:meta-archive');
  assert.equal(cfgV10.workspaceSlotsStorageKey, 'evoslab:v0.10:saved-slots');

  assert.equal(cfgV11.idbDbName, 'evoslab_v01_db');
  assert.equal(cfgV11.workspacePrefsStorageKey, 'evoslab:v0.11:workspace-prefs');
  assert.equal(cfgV11.metaArchiveStorageKey, 'evoslab:v0.11:meta-archive');
  assert.equal(cfgV11.workspaceSlotsStorageKey, 'evoslab:v0.11:saved-slots');
});

test('createStorageConfig normalizes patch versions to major.minor series', () => {
  const patchA = createStorageConfig('0.1.5');
  const patchB = createStorageConfig('v0.1.9');
  const patchC = createStorageConfig('0.11.0');
  const patchD = createStorageConfig('0.11.1');
  const patchE = createStorageConfig('0.12.0');
  const patchF = createStorageConfig('0.13.0');
  const patchG = createStorageConfig('0.14.0');
  const patchH = createStorageConfig('0.14.1');
  const patchI = createStorageConfig('0.14.2');
  const patchJ = createStorageConfig('0.14.3');
  const patchK = createStorageConfig('0.15.0');
  const patchL = createStorageConfig('0.15.1');
  const patchM = createStorageConfig('0.15.2');
  const patchN = createStorageConfig('0.15.3');
  const patchO = createStorageConfig('0.15.4');
  const patchP = createStorageConfig('0.16.0');
  const patchQ = createStorageConfig('0.16.2');

  assert.equal(patchA.metaArchiveStorageKey, 'evoslab:v0.1:meta-archive');
  assert.equal(patchB.metaArchiveStorageKey, 'evoslab:v0.1:meta-archive');
  assert.equal(patchC.workspacePrefsStorageKey, 'evoslab:v0.11:workspace-prefs');
  assert.equal(patchC.metaArchiveStorageKey, 'evoslab:v0.11:meta-archive');
  assert.equal(patchC.workspaceSlotsStorageKey, 'evoslab:v0.11:saved-slots');
  assert.equal(patchD.workspacePrefsStorageKey, 'evoslab:v0.11:workspace-prefs');
  assert.equal(patchD.metaArchiveStorageKey, 'evoslab:v0.11:meta-archive');
  assert.equal(patchD.workspaceSlotsStorageKey, 'evoslab:v0.11:saved-slots');
  assert.equal(patchE.workspacePrefsStorageKey, 'evoslab:v0.12:workspace-prefs');
  assert.equal(patchE.metaArchiveStorageKey, 'evoslab:v0.12:meta-archive');
  assert.equal(patchE.workspaceSlotsStorageKey, 'evoslab:v0.12:saved-slots');
  assert.equal(patchF.workspacePrefsStorageKey, 'evoslab:v0.13:workspace-prefs');
  assert.equal(patchF.metaArchiveStorageKey, 'evoslab:v0.13:meta-archive');
  assert.equal(patchF.workspaceSlotsStorageKey, 'evoslab:v0.13:saved-slots');
  assert.equal(patchG.workspacePrefsStorageKey, 'evoslab:v0.14:workspace-prefs');
  assert.equal(patchG.metaArchiveStorageKey, 'evoslab:v0.14:meta-archive');
  assert.equal(patchG.workspaceSlotsStorageKey, 'evoslab:v0.14:saved-slots');
  assert.equal(patchH.workspacePrefsStorageKey, 'evoslab:v0.14:workspace-prefs');
  assert.equal(patchH.metaArchiveStorageKey, 'evoslab:v0.14:meta-archive');
  assert.equal(patchH.workspaceSlotsStorageKey, 'evoslab:v0.14:saved-slots');
  assert.equal(patchI.workspacePrefsStorageKey, 'evoslab:v0.14:workspace-prefs');
  assert.equal(patchI.metaArchiveStorageKey, 'evoslab:v0.14:meta-archive');
  assert.equal(patchI.workspaceSlotsStorageKey, 'evoslab:v0.14:saved-slots');
  assert.equal(patchJ.workspacePrefsStorageKey, 'evoslab:v0.14:workspace-prefs');
  assert.equal(patchJ.metaArchiveStorageKey, 'evoslab:v0.14:meta-archive');
  assert.equal(patchJ.workspaceSlotsStorageKey, 'evoslab:v0.14:saved-slots');
  assert.equal(patchK.workspacePrefsStorageKey, 'evoslab:v0.15:workspace-prefs');
  assert.equal(patchK.metaArchiveStorageKey, 'evoslab:v0.15:meta-archive');
  assert.equal(patchK.workspaceSlotsStorageKey, 'evoslab:v0.15:saved-slots');
  assert.equal(patchL.workspacePrefsStorageKey, 'evoslab:v0.15:workspace-prefs');
  assert.equal(patchL.metaArchiveStorageKey, 'evoslab:v0.15:meta-archive');
  assert.equal(patchL.workspaceSlotsStorageKey, 'evoslab:v0.15:saved-slots');
  assert.equal(patchM.workspacePrefsStorageKey, 'evoslab:v0.15:workspace-prefs');
  assert.equal(patchM.metaArchiveStorageKey, 'evoslab:v0.15:meta-archive');
  assert.equal(patchM.workspaceSlotsStorageKey, 'evoslab:v0.15:saved-slots');
  assert.equal(patchN.workspacePrefsStorageKey, 'evoslab:v0.15:workspace-prefs');
  assert.equal(patchN.metaArchiveStorageKey, 'evoslab:v0.15:meta-archive');
  assert.equal(patchN.workspaceSlotsStorageKey, 'evoslab:v0.15:saved-slots');
  assert.equal(patchO.workspacePrefsStorageKey, 'evoslab:v0.15:workspace-prefs');
  assert.equal(patchO.metaArchiveStorageKey, 'evoslab:v0.15:meta-archive');
  assert.equal(patchO.workspaceSlotsStorageKey, 'evoslab:v0.15:saved-slots');
  assert.equal(patchP.workspacePrefsStorageKey, 'evoslab:v0.16:workspace-prefs');
  assert.equal(patchP.metaArchiveStorageKey, 'evoslab:v0.16:meta-archive');
  assert.equal(patchP.workspaceSlotsStorageKey, 'evoslab:v0.16:saved-slots');
  assert.equal(patchQ.workspacePrefsStorageKey, 'evoslab:v0.16:workspace-prefs');
  assert.equal(patchQ.metaArchiveStorageKey, 'evoslab:v0.16:meta-archive');
  assert.equal(patchQ.workspaceSlotsStorageKey, 'evoslab:v0.16:saved-slots');
});
