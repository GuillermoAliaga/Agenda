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

      // 1. Pintar caché local inmediatamente si existe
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

      // 2. Sincronizar con el servidor en segundo plano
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

  // ==================== VISTA EDITOR DE NOTA ====================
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
          <View
            style={[
              styles.editorCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            {/* Barra superior del editor */}
            <View
              style={[
                styles.editorTopBar,
                { borderBottomColor: colors.borderSubtle },
              ]}
            >
              <TouchableOpacity
                onPress={() => setEditingMode(false)}
                style={[styles.backBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.backBtnText, { color: colors.text }]}>
                  ← Notas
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
                  style={[
                    styles.actionChip,
                    { backgroundColor: colors.dangerSoft },
                  ]}
                >
                  <Text style={[styles.actionChipText, { color: colors.danger }]}>
                    Eliminar
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Título editable */}
            <TextInput
              style={[styles.editorTitleInput, { color: colors.text }]}
              value={activeNote.title}
              onChangeText={(val) =>
                handleUpdateNote(activeNote.id, { title: val })
              }
              placeholder="Título de la nota..."
              placeholderTextColor={colors.textMuted}
            />

            {/* Cuerpo editable */}
            <TextInput
              style={[styles.editorBodyInput, { color: colors.textSecondary }]}
              value={activeNote.content}
              onChangeText={(val) =>
                handleUpdateNote(activeNote.id, { content: val })
              }
              placeholder="Escribe tus ideas, resúmenes de libros, listas o apuntes aquí..."
              placeholderTextColor={colors.textMuted}
              multiline
              textAlignVertical="top"
            />

            {/* Pie con fecha y contador de palabras/caracteres */}
            <View
              style={[
                styles.editorFooter,
                { borderTopColor: colors.borderSubtle },
              ]}
            >
              <Text style={[styles.footerMetaText, { color: colors.textMuted }]}>
                {saveState === "saving"
                  ? "Guardando..."
                  : `Editado: ${activeNote.updatedAt}`}
              </Text>
              <Text style={[styles.footerMetaText, { color: colors.textMuted }]}>
                {wordCount} palabras · {activeNote.content.length} car.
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
      {/* Cabecera + botón Nueva nota */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <View style={styles.eyebrowRow}>
            <Text style={[styles.eyebrow, { color: colors.primary }]}>
              CUADERNO PERSONAL
            </Text>
            {syncing && (
              <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                · Sincronizando
              </Text>
            )}
          </View>
          <Text style={[styles.heading, { color: colors.text }]}>Notas</Text>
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
            {creating ? "Creando..." : "+ Nueva nota"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Contenedor principal de búsqueda y tarjetas */}
      <View
        style={[
          styles.listCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <TextInput
          style={[
            styles.searchInput,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          placeholder="Buscar en tus notas..."
          placeholderTextColor={colors.textMuted}
          value={noteSearch}
          onChangeText={setNoteSearch}
        />

        {filteredNotes.length === 0 ? (
          <View style={styles.emptyWrap}>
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
                  Crear la primera nota →
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {filteredNotes.map((note) => {
              const isSelected = note.id === selectedNoteId;
              return (
                <TouchableOpacity
                  key={note.id}
                  onPress={() => {
                    setSelectedNoteId(note.id);
                    setSaveState("idle");
                    setEditingMode(true);
                  }}
                  style={[
                    styles.noteItemCard,
                    {
                      backgroundColor: isSelected
                        ? colors.primarySoft
                        : colors.cardSubtle,
                      borderColor: isSelected
                        ? colors.primary
                        : colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.noteItemHeader}>
                    <Text
                      style={[styles.noteItemTitle, { color: colors.text }]}
                      numberOfLines={1}
                    >
                      {note.title.trim() || "Nota sin título"}
                    </Text>

                    {note.pinned && (
                      <View
                        style={[
                          styles.pinBadge,
                          { backgroundColor: colors.primarySoft },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pinBadgeText,
                            { color: colors.primaryText },
                          ]}
                        >
                          ★
                        </Text>
                      </View>
                    )}
                  </View>

                  <Text
                    style={[
                      styles.noteItemPreview,
                      { color: colors.textSecondary },
                    ]}
                    numberOfLines={2}
                  >
                    {note.content.trim() || "Empieza a escribir..."}
                  </Text>

                  <Text
                    style={[styles.noteItemDate, { color: colors.textMuted }]}
                  >
                    {note.updatedAt}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  syncingTag: {
    fontSize: 10,
    fontWeight: "500",
  },
  heading: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
    marginTop: 2,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 16,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
  },
  listCard: {
    borderRadius: 28,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  emptyWrap: {
    paddingVertical: 32,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 14,
  },
  createLinkText: {
    fontSize: 13,
    fontWeight: "600",
  },
  noteItemCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
  },
  noteItemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  noteItemTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  pinBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pinBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  noteItemPreview: {
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  noteItemDate: {
    fontSize: 11,
    marginTop: 8,
  },
  editorScreenWrap: {
    flex: 1,
    padding: 16,
  },
  editorCard: {
    flex: 1,
    borderRadius: 28,
    borderWidth: 1,
    padding: 18,
  },
  editorTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
  },
  backBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  editorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
  },
  actionChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  editorTitleInput: {
    fontSize: 21,
    fontWeight: "700",
    letterSpacing: -0.3,
    marginBottom: 10,
  },
  editorBodyInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
  },
  editorFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 12,
    marginTop: 10,
    borderTopWidth: 1,
  },
  footerMetaText: {
    fontSize: 11,
  },
});