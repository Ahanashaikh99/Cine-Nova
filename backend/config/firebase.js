'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { HttpError } = require('../middleware/errorHandler');

let firebase;
function getFirebase() {
  if (firebase) return firebase;
  const keyPath = path.resolve(__dirname, '../serviceAccountKey.json');
  if (!fs.existsSync(keyPath) && !process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.FIREBASE_PROJECT_ID) {
    throw new HttpError(503, 'Firebase is not configured on the server');
  }
  try {
    const { initializeApp, cert, applicationDefault, getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const { getFirestore } = require('firebase-admin/firestore');
    const credential = fs.existsSync(keyPath) ? cert(JSON.parse(fs.readFileSync(keyPath, 'utf8'))) : applicationDefault();
    const app = getApps()[0] || initializeApp({ credential, ...(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : {}) });
    firebase = { auth: getAuth(app), db: getFirestore(app) };
    return firebase;
  } catch {
    throw new HttpError(503, 'Firebase could not be initialized');
  }
}
module.exports = { getFirebase };
