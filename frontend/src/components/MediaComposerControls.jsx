import { useState, useRef, useEffect } from 'react'
import { Paperclip, Mic, Square, Loader2, X } from 'lucide-react'
import { api } from '../api/client.js'

export default function MediaComposerControls({ conversationId, onSent, onError }) {
  const [uploading, setUploading] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const fileInputRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const chunksRef = useRef([])
  const timerRef = useRef(null)
  const cancelledRef = useRef(false)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop()
      }
    }
  }, [])

  const uploadAndSend = async (fileOrBlob, filename, mimeType) => {
    if (!conversationId) return
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', fileOrBlob, filename)
      const upRes = await api.post('/messages/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      const { url, mediaType } = upRes.data?.data || {}
      if (!url) throw new Error('No se recibió URL del archivo.')

      await api.post(`/messages/conversations/${conversationId}/media`, {
        mediaUrl: url,
        mediaType: mimeType?.startsWith('audio/') ? 'audio' : mediaType,
      })
      if (onSent) await onSent()
    } catch (err) {
      if (onError) onError(err?.response?.data?.error || err.message || 'Error al enviar archivo.')
    } finally {
      setUploading(false)
    }
  }

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await uploadAndSend(file, file.name, file.type)
  }

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      if (onError) onError('Tu navegador no soporta grabación de micrófono.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4'
      const recorder = new MediaRecorder(stream, { mimeType })
      chunksRef.current = []
      cancelledRef.current = false

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        if (timerRef.current) clearInterval(timerRef.current)
        setRecording(false)
        setRecordSeconds(0)
        if (cancelledRef.current || chunksRef.current.length === 0) return

        const blob = new Blob(chunksRef.current, { type: mimeType })
        const ext = mimeType.includes('webm') ? 'webm' : 'm4a'
        await uploadAndSend(blob, `nota-voz-${Date.now()}.${ext}`, mimeType)
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setRecording(true)
      setRecordSeconds(0)
      timerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1)
      }, 1000)
    } catch {
      if (onError) onError('No se pudo acceder al micrófono. Verifica los permisos.')
    }
  }

  const stopAndSend = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      cancelledRef.current = false
      mediaRecorderRef.current.stop()
    }
  }

  const cancelRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      cancelledRef.current = true
      mediaRecorderRef.current.stop()
    }
  }

  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

  return (
    <div className="inline-flex items-center gap-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*,audio/*"
        onChange={handleFileChange}
        className="hidden"
      />
      <button
        type="button"
        disabled={uploading || recording || !conversationId}
        onClick={() => fileInputRef.current?.click()}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-medium hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-40"
        title="Adjuntar imagen, video o audio"
      >
        {uploading ? <Loader2 size={12} className="animate-spin" /> : <Paperclip size={12} />}
        Adjuntar
      </button>

      {!recording ? (
        <button
          type="button"
          disabled={uploading || !conversationId}
          onClick={startRecording}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-100 dark:hover:bg-rose-900/40 disabled:opacity-40"
          title="Grabar nota de voz con micrófono"
        >
          <Mic size={12} />
          Nota de voz
        </button>
      ) : (
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold animate-pulse">
          <span>● {fmtTime(recordSeconds)}</span>
          <button
            type="button"
            onClick={stopAndSend}
            className="px-1.5 py-0.5 rounded bg-white text-rose-700 text-[11px] font-bold"
            title="Detener y enviar"
          >
            <Square size={10} className="inline mr-1" />
            Enviar
          </button>
          <button
            type="button"
            onClick={cancelRecording}
            className="text-white/80 hover:text-white"
            title="Cancelar"
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  )
}
