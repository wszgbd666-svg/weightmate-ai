import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

interface Props {
  children: React.ReactNode;
  /** Injected so the boundary stays testable without a router. */
  onReset?: () => void;
}

interface State {
  error: Error | null;
  info: string | null;
}

/**
 * Catches render-time crashes so a single bad record cannot turn the whole app
 * into a white screen. The raw message is shown only in development; production
 * users get a plain explanation plus a way out.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Keep the component stack around for the dev overlay / future Sentry hook.
    this.setState({ info: info.componentStack ?? null });
    if (__DEV__) {
      console.error('[ErrorBoundary]', error, info.componentStack);
    }
  }

  private reset = (): void => {
    this.setState({ error: null, info: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={{ flex: 1, backgroundColor: '#0B0F12', padding: 24, justifyContent: 'center' }}>
        <Text style={{ color: '#F2F5F7', fontSize: 20, fontWeight: '700', marginBottom: 10 }}>
          出了点问题
        </Text>
        <Text style={{ color: '#9AA6B2', fontSize: 14, lineHeight: 21, marginBottom: 18 }}>
          这个页面没能正常显示。你的记录仍然保存在本地，重新加载不会丢数据。
        </Text>

        {__DEV__ ? (
          <ScrollView style={{ maxHeight: 220, marginBottom: 18 }}>
            <Text style={{ color: '#F87171', fontSize: 11, fontFamily: 'monospace' }}>
              {error.message}
              {info ? `\n${info}` : ''}
            </Text>
          </ScrollView>
        ) : null}

        <Pressable
          onPress={this.reset}
          accessibilityRole="button"
          style={{
            backgroundColor: '#16A34A',
            borderRadius: 12,
            paddingVertical: 13,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '600' }}>重新加载</Text>
        </Pressable>
      </View>
    );
  }
}
