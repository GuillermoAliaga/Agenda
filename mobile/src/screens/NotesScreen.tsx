import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { apiRequest } from "../api/client";
import { getCached, getCachedSync, setCached } from "../cache/store";
import { useTheme } from "../theme";

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  pinned: boolean;
}

type Props = {
  token: string;
};

function formatNoteDate(rawDate?: unknown): string {
  const parsed = rawDate ? new Date(String(rawDate)) : new Date();
  const valid = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return valid.toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeNote(raw: Record<string, unknown>): NoteItem {
  return {
    id: String(raw.id ?? Date.now()),
    title: String(raw.title ?? ""),
    content: String(raw.content ?? ""),
    updatedAt: formatNoteDate(raw.updated_at ?? raw.updatedAt),
    pinned: Boolean(raw.pinned),
  };
}

function extractNormalizedNotes(data: any): NoteItem[] {
  const rawNotes = Array.isArray(data?.notes) ? data.notes : [];
  return rawNotes.map((item: Record<string, unknown>) => normalizeNote(item));
}

export default function NotesScreen({ token }: Props) {
  const { colors } = useTheme();

  const [notes, setNotes] = useState<NoteItem[]>(() =>
    extractNormalizedNotes(getCachedSync<any>("notes_all"))
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(() => {
    const initial = extractNormalizedNotes(getCachedSync<any>("notes_all"));
    return initial[0]?.id ?? null;
  });
  const [noteSearch, setNoteSearch] = useState("");
  const [editingMode, setEditingMode] = useState(false);

  const [syncing, setSyncing] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  const patchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const surfaceStyle = {
    backgroundColor: colors.card,
    borderColor: colors.border,
  };

  const persistNotesCache = useCallback(async (updatedNotes: NoteItem[]) => {
    const existing = (await getCached<any>("notes_all")) || {};
    await setCached("notes_all", {
      ...existing,
      notes: updatedNotes.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        pinned: n.pinned,
        updatedAt: n.updatedAt,
      })),
    });
  }, []);

  const loadNotes = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      const cachedData = await getCached<any>("notes_all");
      if (cachedData && Array.isArray(cachedData.notes)) {
        const cachedNormalized = extractNormalizedNotes(cachedData);
        setNotes(cachedNormalized);
        setSelectedNoteId((prev) =>
          prev && cachedNormalized.some((n) => n.id === prev)
            ? prev
            : cachedNormalized[0]?.id ?? null
        );
      }

      try {
        const data = await apiRequest("/notes", { method: "GET" }, token);
        const normalized = extractNormalizedNotes(data);
        setNotes(normalized);
        setSelectedNoteId((prev) =>
          prev && normalized.some((n) => n.id === prev)
            ? prev
            : normalized[0]?.id ?? null
        );
        setCached("notes_all", data);
      } catch (err: any) {
        if (isRefresh) {
          Alert.alert("Error", err?.message || "No se pudieron cargar las notas.");
        }
      } finally {
        setSyncing(false);
        setRefreshing(false);
      }
    },
    [token]
  );

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    return () => {
      Object.values(patchTimers.current).forEach((t) => clearTimeout(t));
    };
  }, []);

  async function handleCreateNote() {
    if (creating) return;
    setCreating(true);
    try {
      const createdRaw = await apiRequest(
        "/notes",
        {
          method: "POST",
          body: JSON.stringify({ title: "", content: "", pinned: false }),
        },
        token
      );
      const created = normalizeNote(createdRaw as Record<string, unknown>);
      setNotes((prev) => {
        const next = [created, ...prev];
        persistNotesCache(next);
        return next;
      });
      setSelectedNoteId(created.id);
      setSaveState("idle");
      setEditingMode(true);
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo crear la nota.");
    } finally {
      setCreating(false);
    }
  }

  const patchNoteOnServer = async (
    id: string,
    payload: { title?: string; content?: string; pinned?: boolean }
  ) => {
    setSaveState("saving");
    try {
      const updatedRaw = await apiRequest(
        `/notes/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        },
        token
      );
      const updated = normalizeNote(updatedRaw as Record<string, unknown>);
      setNotes((prev) => {
        const next = prev.map((n) =>
          n.id === id ? { ...n, updatedAt: updated.updatedAt } : n
        );
        persistNotesCache(next);
        return next;
      });
      setSaveState("saved");
    } catch {
      setSaveState("idle");
    }
  };

  const handleUpdateNote = (id: string, patch: Partial<NoteItem>) => {
    const nowLabel = formatNoteDate(new Date());
    setNotes((prev) => {
      const next = prev.map((n) =>
        n.id === id ? { ...n, ...patch, updatedAt: nowLabel } : n
      );
      persistNotesCache(next);
      return next;
    });

    const serverPatch: { title?: string; content?: string; pinned?: boolean } = {};
    if (patch.title !== undefined) serverPatch.title = patch.title;
    if (patch.content !== undefined) serverPatch.content = patch.content;
    if (patch.pinned !== undefined) serverPatch.pinned = patch.pinned;

    if (Object.keys(serverPatch).length === 0) return;

    if (
      patch.pinned !== undefined &&
      patch.title === undefined &&
      patch.content === undefined
    ) {
      patchNoteOnServer(id, serverPatch);
      return;
    }

    setSaveState("saving");
    if (patchTimers.current[id]) {
      clearTimeout(patchTimers.current[id]);
    }
    patchTimers.current[id] = setTimeout(() => {
      patchNoteOnServer(id, serverPatch);
    }, 450);
  };

  async function handleDeleteNote(id: string) {
    if (patchTimers.current[id]) {
      clearTimeout(patchTimers.current[id]);
      delete patchTimers.current[id];
    }

    const prevNotes = notes;
    const remaining = notes.filter((n) => n.id !== id);
    setNotes(remaining);
    persistNotesCache(remaining);
    if (selectedNoteId === id) {
      setSelectedNoteId(remaining[0]?.id ?? null);
      setEditingMode(false);
    }

    try {
      await apiRequest(`/notes/${id}`, { method: "DELETE" }, token);
    } catch (err: any) {
      setNotes(prevNotes);
      persistNotesCache(prevNotes);
      Alert.alert("Error", err?.message || "No se pudo eliminar la nota.");
    }
  }

  const filteredNotes = [...notes]
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    .filter(
      (n) =>
        n.title.toLowerCase().includes(noteSearch.trim().toLowerCase()) ||
        n.content.toLowerCase().includes(noteSearch.trim().toLowerCase())
    );

  const activeNote = notes.find((n) => n.id === selectedNoteId) || null;

  // ==================== VISTA EDITOR DE NOTA (Apple Notes limpio) ====================
  if (editingMode && activeNote) {
    const wordCount = activeNote.content.trim()
      ? activeNote.content.trim().split(/\s+/).length
      : 0;

    return (
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.bg }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.editorScreenWrap}>
          {/* Barra superior limpia */}
          <View
            style={[
              styles.editorTopBar,
              { borderBottomColor: colors.borderSubtle },
            ]}
          >
            <TouchableOpacity
              onPress={() => setEditingMode(false)}
              style={styles.backBtn}
            >
              <Text style={[styles.backBtnText, { color: colors.primary }]}>
                ‹ Notas
              </Text>
            </TouchableOpacity>

            <View style={styles.editorActions}>
              <TouchableOpacity
                onPress={() =>
                  handleUpdateNote(activeNote.id, { pinned: !activeNote.pinned })
                }
                style={[
                  styles.actionChip,
                  {
                    backgroundColor: activeNote.pinned
                      ? colors.primarySoft
                      : colors.pillBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.actionChipText,
                    {
                      color: activeNote.pinned
                        ? colors.primaryText
                        : colors.textSecondary,
                    },
                  ]}
                >
                  {activeNote.pinned ? "Fijada ★" : "Fijar"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleDeleteNote(activeNote.id)}
                style={[styles.actionChip, { backgroundColor: colors.dangerSoft }]}
              >
                <Text style={[styles.actionChipText, { color: colors.danger }]}>
                  Eliminar
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View
            style={[
              styles.editorCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <TextInput
              style={[styles.editorTitleInput, { color: colors.text }]}
              value={activeNote.title}
              onChangeText={(val) =>
                handleUpdateNote(activeNote.id, { title: val })
              }
              placeholder="Título"
              placeholderTextColor={colors.textMuted}
            />

            <TextInput
              style={[styles.editorBodyInput, { color: colors.textSecondary }]}
              value={activeNote.content}
              onChangeText={(val) =>
                handleUpdateNote(activeNote.id, { content: val })
              }
              placeholder="Empieza a escribir..."
              placeholderTextColor={colors.textMuted}
              multiline
              textAlignVertical="top"
            />

            <View
              style={[
                styles.editorFooter,
                { borderTopColor: colors.borderSubtle },
              ]}
            >
              <Text style={[styles.footerMetaText, { color: colors.textMuted }]}>
                {saveState === "saving"
                  ? "Guardando..."
                  : `Editado · ${activeNote.updatedAt}`}
              </Text>
              <Text style={[styles.footerMetaText, { color: colors.textMuted }]}>
                {wordCount} pal. · {activeNote.content.length} car.
              </Text>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    );
  }

  // ==================== VISTA LISTA DE NOTAS ====================
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadNotes(true)}
          tintColor={colors.primary}
        />
      }
    >
      {/* Cabecera */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <View style={styles.titleRow}>
            <Text style={[styles.heading, { color: colors.text }]}>Notas</Text>
            {syncing && (
              <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                · Sincronizando
              </Text>
            )}
          </View>
        </View>

        <TouchableOpacity
          onPress={handleCreateNote}
          disabled={creating}
          style={[
            styles.primaryBtn,
            { backgroundColor: colors.primary },
            creating && styles.disabled,
          ]}
        >
          <Text style={styles.primaryBtnText}>
            {creating ? "..." : "+ Nueva nota"}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.searchSurface, surfaceStyle]}>
        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: colors.inputBg, color: colors.text },
          ]}
          placeholder="Buscar notas..."
          placeholderTextColor={colors.textMuted}
          value={noteSearch}
          onChangeText={setNoteSearch}
        />
      </View>

      {filteredNotes.length === 0 ? (
        <View style={[styles.surface, styles.emptyWrap, surfaceStyle]}>
          <Text style={[styles.emptyTitle, { color: colors.textMuted }]}>
            {notes.length === 0
              ? "Todavía no tienes notas."
              : "Sin resultados para esa búsqueda."}
          </Text>
          {notes.length === 0 && (
            <TouchableOpacity
              onPress={handleCreateNote}
              style={{ marginTop: 10 }}
            >
              <Text style={[styles.createLinkText, { color: colors.primary }]}>
                Crear la primera nota
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <View style={styles.notesList}>
          {filteredNotes.map((note) => (
            <TouchableOpacity
              key={note.id}
              onPress={() => {
                setSelectedNoteId(note.id);
                setSaveState("idle");
                setEditingMode(true);
              }}
              style={[styles.noteCard, surfaceStyle]}
            >
              <View style={styles.noteRowHeader}>
                <Text
                  style={[styles.noteRowTitle, { color: colors.text }]}
                  numberOfLines={1}
                >
                  {note.title.trim() || "Nota sin título"}
                </Text>

                {note.pinned && (
                  <Text style={[styles.pinStar, { color: colors.primary }]}>
                    ★
                  </Text>
                )}
              </View>

              <Text
                style={[styles.noteRowPreview, { color: colors.textSecondary }]}
                numberOfLines={2}
              >
                {note.content.trim() || "Sin texto adicional"}
              </Text>

              <Text style={[styles.noteRowDate, { color: colors.textMuted }]}>
                {note.updatedAt}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 32,
    gap: 18,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  heading: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.9,
  },
  syncingTag: {
    fontSize: 11,
  },
  primaryBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderRadius: 14,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.45,
  },
  surface: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  searchSurface: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 5,
  },
  searchInput: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  notesList: {
    gap: 10,
  },
  noteCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 15,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  emptyWrap: {
    paddingVertical: 28,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 14,
  },
  createLinkText: {
    fontSize: 13,
    fontWeight: "600",
  },
  noteRowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  noteRowTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  pinStar: {
    fontSize: 13,
    fontWeight: "700",
  },
  noteRowPreview: {
    fontSize: 13,
    marginTop: 3,
  },
  noteRowDate: {
    fontSize: 11,
    marginTop: 5,
  },
  editorScreenWrap: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
  },
  editorCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  editorTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    marginBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    paddingVertical: 4,
    paddingRight: 12,
  },
  backBtnText: {
    fontSize: 16,
    fontWeight: "600",
  },
  editorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionChip: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 99,
  },
  actionChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  editorTitleInput: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.7,
    marginBottom: 12,
  },
  editorBodyInput: {
    flex: 1,
    fontSize: 16,
    lineHeight: 24,
  },
  editorFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 10,
    marginTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerMetaText: {
    fontSize: 11,
  },
});