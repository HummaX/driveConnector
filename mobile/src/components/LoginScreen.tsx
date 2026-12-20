import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Eye, EyeOff, Globe, Lock, User } from 'lucide-react-native';
import { UserSession } from '../types';
import { api } from '../services/api';
import { getServerUrl, setServerUrl } from '../services/serverConfig';
import { FONTS } from '../theme/typography';
import { BrandLogo } from './BrandLogo';
import { LinearFade } from './ui/LinearFade';

const LOGIN_FADE_COLORS = ['rgba(124,58,237,0.22)', 'rgba(9,9,13,0)'] as const;
const LOGIN_FADE_STYLE = { height: 320 } as const;

interface LoginScreenProps {
  onSuccess: (user: UserSession) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [focusedField, setFocusedField] = useState<'username' | 'password' | 'server' | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const [serverInput, setServerInput] = useState(() => getServerUrl());
  const passwordInputRef = useRef<TextInput>(null);

  const handleSubmit = async () => {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setErrorMsg('Enter both your username and password.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const cleanServer = serverInput.trim();
      if (cleanServer && cleanServer !== getServerUrl()) {
        await setServerUrl(cleanServer);
      }
      const user = await api.login(cleanUser, password);
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Incorrect username or password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <LinearFade colors={LOGIN_FADE_COLORS} style={LOGIN_FADE_STYLE} />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          <View style={styles.brandCenter}>
            <View style={styles.logoWrap}>
              <BrandLogo size={30} />
            </View>
            <Text style={styles.title}>Lumio</Text>
            <Text style={styles.subtitle}>
              Sign in to stream and download your personal library.
            </Text>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Username</Text>
            <View style={[styles.inputRow, focusedField === 'username' && styles.inputRowFocused]}>
              <User size={15} color={focusedField === 'username' ? '#c4b5fd' : '#71717a'} />
              <TextInput
                value={username}
                onChangeText={setUsername}
                onFocus={() => setFocusedField('username')}
                onBlur={() => setFocusedField((prev) => (prev === 'username' ? null : prev))}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="username"
                autoComplete="username"
                placeholder="Enter your username"
                placeholderTextColor="#52525b"
                style={styles.input}
                returnKeyType="next"
                onSubmitEditing={() => passwordInputRef.current?.focus()}
              />
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password</Text>
            <View style={[styles.inputRow, focusedField === 'password' && styles.inputRowFocused]}>
              <Lock size={15} color={focusedField === 'password' ? '#c4b5fd' : '#71717a'} />
              <TextInput
                ref={passwordInputRef}
                value={password}
                onChangeText={setPassword}
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField((prev) => (prev === 'password' ? null : prev))}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="password"
                placeholder="Enter your password"
                placeholderTextColor="#52525b"
                style={styles.input}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={8}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <EyeOff size={16} color="#a1a1aa" />
                ) : (
                  <Eye size={16} color="#a1a1aa" />
                )}
              </TouchableOpacity>
            </View>
          </View>

          {errorMsg ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{errorMsg}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handleSubmit}
            disabled={submitting}
            style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#09090b" />
            ) : (
              <Text style={styles.submitText}>Sign In</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setServerOpen((v) => !v)}
            style={styles.serverToggleBtn}
          >
            <Globe size={12} color="#71717a" />
            <Text style={styles.serverToggleText} numberOfLines={1}>
              {serverOpen ? 'Hide server URL' : `Server: ${getServerUrl().replace(/^https?:\/\//, '')}`}
            </Text>
          </TouchableOpacity>

          {serverOpen && (
            <View style={styles.field}>
              <Text style={styles.label}>Server URL</Text>
              <View style={[styles.inputRow, focusedField === 'server' && styles.inputRowFocused]}>
                <Globe size={15} color={focusedField === 'server' ? '#c4b5fd' : '#71717a'} />
                <TextInput
                  value={serverInput}
                  onChangeText={setServerInput}
                  onFocus={() => setFocusedField('server')}
                  onBlur={() => setFocusedField((prev) => (prev === 'server' ? null : prev))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://app.driveconnector.site"
                  placeholderTextColor="#52525b"
                  style={styles.input}
                />
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#111114',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    padding: 22,
    gap: 14,
  },
  brandCenter: { alignItems: 'center', gap: 6, marginBottom: 4 },
  logoWrap: {
    width: 62,
    height: 62,
    borderRadius: 18,
    backgroundColor: '#1d1633',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: { color: '#fafafa', fontSize: 23, fontFamily: FONTS.extrabold, letterSpacing: -0.5 },
  subtitle: { color: '#a1a1aa', fontSize: 12.5, fontFamily: FONTS.regular, textAlign: 'center', lineHeight: 18 },
  field: { gap: 6 },
  label: { color: '#d4d4d8', fontSize: 12, fontFamily: FONTS.semibold },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#09090b',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    height: 44,
  },
  inputRowFocused: {
    borderColor: '#a78bfa',
    backgroundColor: '#12121d',
  },
  input: { flex: 1, color: '#fafafa', fontSize: 14, fontFamily: FONTS.medium },
  errBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
    borderRadius: 12,
    padding: 10,
  },
  errText: { color: '#fca5a5', fontSize: 12 },
  submitBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitText: { color: '#09090b', fontSize: 14, fontFamily: FONTS.extrabold },
  serverToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 2,
  },
  serverToggleText: { color: '#71717a', fontSize: 11, fontWeight: '600' },
});
