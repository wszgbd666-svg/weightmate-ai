import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronIcon } from '../src/components/icons';
import { Banner, Button, Card, Chip, Divider, EmptyState, Row, Screen, SectionHeader, TextField } from '../src/components/ui';
import { fmtBytes, PRIVATE_DOC_KINDS, validatePickedDoc, type PickedDoc } from '../src/lib/myDocs';
import {
  deleteMyDoc,
  getMyDoc,
  listMyDocs,
  PrivateDocsError,
  uploadMyDoc,
  type PrivateDocDetail,
  type PrivateDocMeta,
} from '../src/lib/privateDocs';
import { useI18n } from '../src/i18n';
import { useTheme } from '../src/theme';

/**
 * 我的私有资料：每位用户独立上传体检报告 / 术后康复计划等，网页端与 App
 * 共用同一个账号的资料库；AI 教练回答时会引用并注明出自哪份资料。
 */
export default function MyFilesScreen() {
  const { c, spacing, radius } = useTheme();
  const { language } = useI18n();
  const router = useRouter();

  const [files, setFiles] = useState<PrivateDocMeta[]>([]);
  const [max, setMax] = useState(20);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [picked, setPicked] = useState<PickedDoc | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('auto');
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const [preview, setPreview] = useState<PrivateDocDetail | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewVisible = previewBusy || preview !== null;
  const en = language === 'en';

  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    setLoadErr(null);
    try {
      const data = await listMyDocs();
      setFiles(data.files);
      setMax(data.max);
      setNeedLogin(false);
    } catch (e) {
      if (e instanceof PrivateDocsError && e.code === 'auth') {
        setNeedLogin(true);
        setFiles([]);
      } else {
        setLoadErr(e instanceof Error ? e.message : '加载失败，请下拉重试');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    void load(true);
  };

  const sizeFromUri = async (uri: string): Promise<number> => {
    try {
      const info = await FileSystem.getInfoAsync(uri, { size: true });
      if (info.exists && 'size' in info && typeof info.size === 'number') return info.size;
    } catch {
      // size is only a guard; the server enforces the limit too
    }
    return 0;
  };

  const pickDocument = async () => {
    if (uploading) return;
    setMsg(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'text/plain',
          'text/markdown',
          'text/csv',
          'application/json',
          'image/*',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      let size = typeof asset.size === 'number' ? asset.size : 0;
      if (!size) size = await sizeFromUri(asset.uri);
      const checked = validatePickedDoc({ name: asset.name, size, mimeType: asset.mimeType });
      if (!checked.ok) {
        setMsg({ text: checked.error, error: true });
        return;
      }
      setPicked({ uri: asset.uri, name: checked.name, mimeType: checked.mimeType, size: checked.size });
    } catch {
      setMsg({ text: '无法打开文件选择器，请重试', error: true });
    }
  };

  const pickFromImage = async (fromCamera: boolean) => {
    if (uploading) return;
    setMsg(null);
    try {
      const permission = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setMsg({ text: '需要相机或相册权限才能选择图片', error: true });
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({ quality: 0.9, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({
            quality: 0.9,
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
          });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      // 1600px JPEG keeps small print legible for OCR while staying well under 10MB.
      const shrunk = await ImageManipulator.manipulateAsync(
        result.assets[0].uri,
        [{ resize: { width: 1600 } }],
        { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG },
      );
      const size = await sizeFromUri(shrunk.uri);
      const checked = validatePickedDoc({
        name: `资料照片-${Date.now()}.jpg`,
        size,
        mimeType: 'image/jpeg',
      });
      if (!checked.ok) {
        setMsg({ text: checked.error, error: true });
        return;
      }
      setPicked({ uri: shrunk.uri, name: checked.name, mimeType: checked.mimeType, size: checked.size });
    } catch {
      setMsg({ text: '选择图片失败，请重试', error: true });
    }
  };

  const pickPhoto = () => {
    Alert.alert('添加图片资料', '体检报告、出院小结可以直接拍照或从相册选择，服务器会自动识别图片中的文字。', [
      { text: '拍照', onPress: () => void pickFromImage(true) },
      { text: '从相册选择', onPress: () => void pickFromImage(false) },
      { text: '取消', style: 'cancel' },
    ]);
  };

  const upload = async () => {
    if (uploading) return;
    if (!picked) {
      setMsg({ text: '请先选择要上传的文件或图片', error: true });
      return;
    }
    setUploading(true);
    setMsg({ text: '正在上传并解析（图片文字识别可能需要几秒）…' });
    try {
      const file = await uploadMyDoc(picked, { title, kind });
      setMsg({
        text: `已解析并保存《${file.title}》（${file.kind_label}，${file.text_chars} 字 / ${file.chunks_count} 段）。现在可以在 AI 教练里问「根据我上传的${file.kind_label}，下一步怎么做」。`,
      });
      setPicked(null);
      setTitle('');
      setKind('auto');
      await load(true);
    } catch (e) {
      if (e instanceof PrivateDocsError && e.code === 'auth') {
        setNeedLogin(true);
      }
      setMsg({ text: e instanceof Error ? e.message : '上传失败，请重试', error: true });
    } finally {
      setUploading(false);
    }
  };

  const openPreview = async (file: PrivateDocMeta) => {
    if (previewBusy) return;
    setPreviewBusy(true);
    setPreview(null);
    try {
      const detail = await getMyDoc(file.id);
      setPreview(detail);
    } catch (e) {
      setPreviewBusy(false);
      setMsg({ text: e instanceof Error ? e.message : '读取资料失败', error: true });
    } finally {
      setPreviewBusy(false);
    }
  };

  const confirmDelete = (file: PrivateDocMeta) => {
    Alert.alert('删除私有资料', `删除《${file.title}》？删除后 AI 教练将不再引用它，且无法恢复。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteMyDoc(file.id);
              setMsg({ text: `已删除《${file.title}》。` });
              setPreview(null);
              await load(true);
            } catch (e) {
              setMsg({ text: e instanceof Error ? e.message : '删除失败，请重试', error: true });
            }
          })();
        },
      },
    ]);
  };

  const fmtDate = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(en ? 'en-US' : 'zh-CN');
  };

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <Row style={{ marginTop: spacing.sm }}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={{ paddingRight: spacing.sm }}>
          <View style={{ transform: [{ rotate: '180deg' }] }}>
            <ChevronIcon color={c.textSecondary} />
          </View>
        </Pressable>
        <Text style={{ color: c.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.3, flex: 1 }}>
          我的私有资料
        </Text>
      </Row>

      <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 18 }}>
        上传体检报告、出院小结、术后康复计划或饮食/训练方案（PDF、Word、图片、TXT，单份 ≤ 10MB）。只有你自己能看到；AI
        教练回答时会检索并注明出自哪份资料，网页端与 App 共用同一个账号的资料库。
      </Text>

      {needLogin ? (
        <>
          <Banner
            tone="info"
            title="先登录同步账号"
            body="私有资料按账号隔离保存。请先在「我的 → 账号与云同步」用与网页端相同的邮箱登录，再回来上传。"
          />
          <Button label="去登录" onPress={() => router.push('/profile')} />
        </>
      ) : (
        <>
          <SectionHeader title="上传新资料" />
          <Card>
            <Row>
              <View style={{ flexDirection: 'row', gap: spacing.sm, flexShrink: 1 }}>
                <Button
                  label="选择文件"
                  variant="secondary"
                  full={false}
                  disabled={uploading}
                  onPress={() => void pickDocument()}
                />
                <Button
                  label="拍照 / 相册"
                  variant="secondary"
                  full={false}
                  disabled={uploading}
                  onPress={pickPhoto}
                />
              </View>
            </Row>
            <Text style={{ color: picked ? c.text : c.textTertiary, fontSize: 12.5 }}>
              {picked
                ? `已选择：${picked.name}（${picked.size ? fmtBytes(picked.size) : '大小未知'}）`
                : '未选择文件 · 支持 PDF / DOCX / 图片 / TXT'}
            </Text>
            <TextField
              label="标题（可选）"
              value={title}
              onChangeText={setTitle}
              placeholder="例如：2026 年 10 月体检报告；留空用文件名"
              maxLength={80}
            />
            <View style={{ gap: spacing.sm }}>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>资料类型</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {PRIVATE_DOC_KINDS.map((item) => (
                  <Chip
                    key={item.value}
                    label={item.label}
                    active={kind === item.value}
                    onPress={() => setKind(item.value)}
                  />
                ))}
              </View>
            </View>
            <Button
              label={uploading ? '解析中…' : '上传并解析'}
              loading={uploading}
              disabled={!picked || uploading}
              onPress={() => void upload()}
            />
            {msg ? (
              <Text style={{ color: msg.error ? c.danger : c.textSecondary, fontSize: 12, lineHeight: 17 }}>
                {msg.text}
              </Text>
            ) : null}
          </Card>

          <SectionHeader title="已上传的资料" action={`${files.length} / ${max} 份`} />
          {loading ? (
            <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
              <ActivityIndicator color={c.accent} />
            </View>
          ) : loadErr ? (
            <>
              <Banner tone="warning" body={`${loadErr}（下拉可重试）`} />
            </>
          ) : files.length === 0 ? (
            <EmptyState
              title="还没有私有资料"
              hint="上传体检报告或术后康复计划后，在 AI 教练里问「根据我的资料，下一步怎么做」。"
            />
          ) : (
            <View style={{ gap: spacing.md }}>
              {files.map((f) => (
                <Card key={f.id}>
                  <Row>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 }}>
                      <View
                        style={{
                          backgroundColor: c.accentSoft,
                          borderRadius: radius.sm,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                        }}
                      >
                        <Text style={{ color: c.accent, fontSize: 11, fontWeight: '600' }}>
                          {f.kind_label || '私有资料'}
                        </Text>
                      </View>
                    </View>
                    <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                      {[f.size_bytes ? fmtBytes(f.size_bytes) : '', fmtDate(f.created_at)].filter(Boolean).join(' · ')}
                    </Text>
                  </Row>
                  <View style={{ gap: 2 }}>
                    <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{f.title}</Text>
                    <Text style={{ color: c.textSecondary, fontSize: 12 }} numberOfLines={1}>
                      {f.filename} · {f.text_chars} 字 / {f.chunks_count} 段
                    </Text>
                  </View>
                  <Divider />
                  <Row>
                    <Pressable onPress={() => void openPreview(f)} hitSlop={8}>
                      <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>查看原文</Text>
                    </Pressable>
                    <Pressable onPress={() => confirmDelete(f)} hitSlop={8}>
                      <Text style={{ color: c.danger, fontSize: 13, fontWeight: '600' }}>删除</Text>
                    </Pressable>
                  </Row>
                </Card>
              ))}
            </View>
          )}

          <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 16 }}>
            提示：资料内容仅作为 AI 教练的参考信息，不能替代医生诊断；涉及用药、伤口或复查安排请遵医嘱。
          </Text>
        </>
      )}

      <Modal visible={previewVisible} transparent animationType="slide" onRequestClose={() => setPreview(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: c.surface,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
              padding: spacing.lg,
              maxHeight: '86%',
              gap: spacing.sm,
            }}
          >
            <Row>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: '700', flex: 1 }} numberOfLines={1}>
                {preview?.title || '资料原文'}
              </Text>
              <Pressable onPress={() => setPreview(null)} hitSlop={12}>
                <Text style={{ color: c.textSecondary, fontSize: 15 }}>关闭</Text>
              </Pressable>
            </Row>
            {preview ? (
              <>
                <Text style={{ color: c.textSecondary, fontSize: 11.5 }}>
                  {[
                    preview.kind_label,
                    preview.filename,
                    `${preview.text_chars} 字 / ${preview.chunks_count} 段`,
                    preview.size_bytes ? fmtBytes(preview.size_bytes) : '',
                    preview.created_at ? `上传于 ${fmtDate(preview.created_at)}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }}>
                  <Text selectable style={{ color: c.text, fontSize: 13, lineHeight: 21 }}>
                    {preview.text || '（没有提取到文字，请检查文件是否清晰）'}
                  </Text>
                </ScrollView>
              </>
            ) : (
              <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
                <ActivityIndicator color={c.accent} />
                <Text style={{ color: c.textSecondary, fontSize: 12, marginTop: spacing.sm }}>读取资料中…</Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
