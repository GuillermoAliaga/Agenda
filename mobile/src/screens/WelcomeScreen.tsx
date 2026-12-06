import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

interface WelcomeScreenProps {
  username: string;
  onFinish: () => void;
  durationMs?: number;
}

export default function WelcomeScreen({
  username,
  onFinish,
  durationMs = 1800,
}: WelcomeScreenProps) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(14)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 420,
        useNativeDriver: true,
      }),
    ]).start();

    const timer = setTimeout(() => {
      onFinish();
    }, durationMs);

    return () => clearTimeout(timer);
  }, [durationMs, onFinish, opacity, translateY]);

  const initial = (username?.trim()?.[0] || 'U').toUpperCase();

  return (
    <Pressable style={styles.container} onPress={onFinish}>
      <Animated.View
        style={[
          styles.content,
          {
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>

        <Text style={styles.subtitle}>AGENDA PERSONAL</Text>
        <Text style={styles.title}>Bienvenido,</Text>
        <Text style={styles.username}>{username || 'Usuario'}</Text>

        <View style={styles.pill}>
          <Text style={styles.pillText}>Preparando tu día...</Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#09090D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  content: {
    alignItems: 'center',
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: '#4F5BD5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
    shadowColor: '#4F5BD5',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
    elevation: 8,
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
  },
  subtitle: {
    color: '#8E93A5',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginBottom: 8,
  },
  title: {
    color: '#A1A1AA',
    fontSize: 26,
    fontWeight: '500',
  },
  username: {
    color: '#FFFFFF',
    fontSize: 34,
    fontWeight: '800',
    marginTop: 2,
    textAlign: 'center',
  },
  pill: {
    marginTop: 28,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(79, 91, 213, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(79, 91, 213, 0.35)',
  },
  pillText: {
    color: '#AEB4FF',
    fontSize: 12,
    fontWeight: '600',
  },
});