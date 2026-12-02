import AsyncStorage from '@react-native-async-storage/async-storage';
import { UserSession } from '../types';

const AUTH_STORAGE_KEY = 'cc_mobile_auth_v1';

interface StoredAuthPayload {
  token: string;
  user: UserSession;
}

let _token: string | null = null;
let _user: UserSession | null = null;

export function getAuthToken(): string | null {
  return _token;
}

export function getCachedUser(): UserSession | null {
  return _user;
}

export async function loadAuthSession(): Promise<{ token: string | null; user: UserSession | null }> {
  try {
    const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAuthPayload;
      if (parsed && typeof parsed.token === 'string' && parsed.token && parsed.user?.username) {
        _token = parsed.token;
        _user = parsed.user;
      }
    }
  } catch {
    // ignore storage read error
  }
  return { token: _token, user: _user };
}

export async function saveAuthSession(token: string, user: UserSession): Promise<void> {
  _token = token;
  _user = user;
  try {
    await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token, user }));
  } catch {
    // ignore storage write error
  }
}

export async function clearAuthSession(): Promise<void> {
  _token = null;
  _user = null;
  try {
    await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore storage remove error
  }
}
