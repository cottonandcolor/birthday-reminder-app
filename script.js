const STORAGE_KEY = 'birthday-reminders-v1'
const SUPABASE_URL_KEY = 'birthday-supabase-url'
const SUPABASE_ANON_KEY = 'birthday-supabase-anon-key'
const SUPABASE_TABLE = 'birthday_reminders'

const form = document.getElementById('birthday-form')
const voiceFillAllButton = document.getElementById('voice-fill-all')
const nameInput = document.getElementById('name')
const birthdayInput = document.getElementById('birthday')
const messageInput = document.getElementById('message')
const voiceStatus = document.getElementById('voice-status')
const micButtons = document.querySelectorAll('[data-voice-target]')
const todayList = document.getElementById('today-list')
const allList = document.getElementById('all-list')
const todayItemTemplate = document.getElementById('today-item-template')
const allItemTemplate = document.getElementById('all-item-template')
const supabaseUrlInput = document.getElementById('supabase-url')
const supabaseAnonKeyInput = document.getElementById('supabase-anon-key')
const connectDbButton = document.getElementById('connect-db')
const useLocalOnlyButton = document.getElementById('use-local-only')
const dbStatus = document.getElementById('db-status')
const SpeechRecognitionClass =
  window.SpeechRecognition || window.webkitSpeechRecognition

let reminders = []
let activeRecognition = null
let activeMicButton = null
let supabaseClient = null
let dbMode = 'local'

function setDbStatus(text, isError = false) {
  dbStatus.textContent = text
  dbStatus.style.color = isError ? '#b91c1c' : '#3552df'
}

function loadRemindersFromLocal() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored ? JSON.parse(stored) : []
  } catch {
    return []
  }
}

function saveRemindersToLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(reminders))
}

function saveSupabaseConfig(url, anonKey) {
  localStorage.setItem(SUPABASE_URL_KEY, url)
  localStorage.setItem(SUPABASE_ANON_KEY, anonKey)
}

function clearSupabaseConfig() {
  localStorage.removeItem(SUPABASE_URL_KEY)
  localStorage.removeItem(SUPABASE_ANON_KEY)
}

function getStoredSupabaseConfig() {
  return {
    url: localStorage.getItem(SUPABASE_URL_KEY) ?? '',
    anonKey: localStorage.getItem(SUPABASE_ANON_KEY) ?? '',
  }
}

async function connectSupabase(url, anonKey) {
  if (!window.supabase?.createClient) {
    setDbStatus('Supabase client did not load. Refresh and retry.', true)
    return false
  }

  try {
    const client = window.supabase.createClient(url, anonKey)
    const { error } = await client.from(SUPABASE_TABLE).select('id').limit(1)
    if (error) {
      throw error
    }
    supabaseClient = client
    dbMode = 'supabase'
    saveSupabaseConfig(url, anonKey)
    setDbStatus('Connected to Supabase. Data now syncs to cloud.')
    return true
  } catch (error) {
    setDbStatus(
      `Could not connect: ${error.message}. Ensure table "${SUPABASE_TABLE}" exists and RLS policy allows anon access.`,
      true,
    )
    return false
  }
}

async function loadReminders() {
  if (dbMode === 'supabase' && supabaseClient) {
    const { data, error } = await supabaseClient
      .from(SUPABASE_TABLE)
      .select('id, name, birthday, message')
      .order('birthday', { ascending: true })

    if (error) {
      setDbStatus(`Cloud load failed, using local data: ${error.message}`, true)
      dbMode = 'local'
      reminders = loadRemindersFromLocal()
      return
    }

    reminders = data ?? []
    return
  }

  reminders = loadRemindersFromLocal()
}

async function addReminder(reminder) {
  if (dbMode === 'supabase' && supabaseClient) {
    const { error } = await supabaseClient.from(SUPABASE_TABLE).insert(reminder)
    if (error) {
      setDbStatus(`Cloud save failed: ${error.message}`, true)
      return false
    }
    reminders.push(reminder)
    return true
  }

  reminders.push(reminder)
  saveRemindersToLocal()
  return true
}

async function deleteReminderById(id) {
  if (dbMode === 'supabase' && supabaseClient) {
    const { error } = await supabaseClient.from(SUPABASE_TABLE).delete().eq('id', id)
    if (error) {
      setDbStatus(`Cloud delete failed: ${error.message}`, true)
      return false
    }
  }

  reminders = reminders.filter((entry) => entry.id !== id)
  if (dbMode === 'local') {
    saveRemindersToLocal()
  }
  return true
}

function getMonthDayParts(dateString) {
  const [year, month, day] = dateString.split('-').map(Number)
  return { year, month, day }
}

function isBirthdayToday(dateString, now = new Date()) {
  const { month, day } = getMonthDayParts(dateString)
  return now.getMonth() + 1 === month && now.getDate() === day
}

function nextBirthdayDate(dateString, now = new Date()) {
  const { month, day } = getMonthDayParts(dateString)
  const currentYear = now.getFullYear()
  let next = new Date(currentYear, month - 1, day)

  if (next < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
    next = new Date(currentYear + 1, month - 1, day)
  }

  return next
}

function daysUntilBirthday(dateString, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const next = nextBirthdayDate(dateString, now)
  const diffMs = next.getTime() - today.getTime()
  return Math.round(diffMs / (1000 * 60 * 60 * 24))
}

function formatDate(dateString) {
  const { year, month, day } = getMonthDayParts(dateString)
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

function renderWish(message, name) {
  return message.replaceAll('{name}', name)
}

function setVoiceStatus(text, isError = false) {
  voiceStatus.textContent = text
  voiceStatus.style.color = isError ? '#b91c1c' : '#2f4cd6'
}

function stopActiveRecognition() {
  if (activeRecognition) {
    activeRecognition.stop()
    activeRecognition = null
  }
  if (activeMicButton) {
    activeMicButton.classList.remove('listening')
    activeMicButton = null
  }
}

function parseSpokenDateToISO(text) {
  const normalized = text
    .toLowerCase()
    .replaceAll('slash', '/')
    .replaceAll('-', '/')
    .replaceAll('.', '/')
    .replace(/\s+/g, ' ')
    .trim()

  const directDate = new Date(normalized)
  if (!Number.isNaN(directDate.getTime())) {
    const year = directDate.getFullYear()
    const month = String(directDate.getMonth() + 1).padStart(2, '0')
    const day = String(directDate.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  const mmddyyyy = normalized.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (mmddyyyy) {
    const month = Number(mmddyyyy[1])
    const day = Number(mmddyyyy[2])
    const year = Number(mmddyyyy[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  const monthDay = normalized.match(/^(\d{1,2})\/(\d{1,2})$/)
  if (monthDay) {
    const month = Number(monthDay[1])
    const day = Number(monthDay[2])
    const year = new Date().getFullYear()
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  return null
}

function cleanupVoicePart(value) {
  return value ? value.trim().replace(/[.,;:]$/, '') : ''
}

function extractAllFieldsFromSpeech(transcript) {
  const raw = transcript.trim()
  const compact = raw.replace(/\s+/g, ' ')

  const nameMatch = compact.match(
    /(?:name)\s*(?:is|:)?\s*([a-z][a-z\s'-]*?)(?=,\s*| birthday| date| message| wish|$)/i,
  )
  const birthdayMatch = compact.match(
    /(?:birthday|date)\s*(?:is|on|:)?\s*(.+?)(?=,\s*| message| wish|$)/i,
  )
  const messageMatch = compact.match(/(?:message|wish)\s*(?:is|:)?\s*(.+)$/i)

  let name = cleanupVoicePart(nameMatch?.[1] ?? '')
  let birthdayRaw = cleanupVoicePart(birthdayMatch?.[1] ?? '')
  let message = cleanupVoicePart(messageMatch?.[1] ?? '')

  if (!name || !birthdayRaw || !message) {
    const parts = compact
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)

    if (!name && parts[0]) {
      name = cleanupVoicePart(parts[0].replace(/^name\s*(is|:)?\s*/i, ''))
    }

    if (!birthdayRaw && parts[1]) {
      birthdayRaw = cleanupVoicePart(
        parts[1].replace(/^(birthday|date)\s*(is|on|:)?\s*/i, ''),
      )
    }

    if (!message && parts[2]) {
      message = cleanupVoicePart(
        parts.slice(2).join(', ').replace(/^(message|wish)\s*(is|:)?\s*/i, ''),
      )
    }
  }

  const birthday = birthdayRaw ? parseSpokenDateToISO(birthdayRaw) : null

  return { name, birthdayRaw, birthday, message }
}

function fillFieldFromSpeech(target, transcript) {
  if (target === 'name') {
    nameInput.value = transcript.trim()
    return true
  }

  if (target === 'message') {
    messageInput.value = transcript.trim()
    return true
  }

  if (target === 'birthday') {
    const isoDate = parseSpokenDateToISO(transcript)
    if (!isoDate) {
      setVoiceStatus(
        'Could not understand birthday date. Try "March 14 1995" or "03/14/1995".',
        true,
      )
      return false
    }
    birthdayInput.value = isoDate
    return true
  }

  if (target === 'all') {
    const parsed = extractAllFieldsFromSpeech(transcript)
    const missing = []

    if (!parsed.name) {
      missing.push('name')
    }
    if (!parsed.birthday) {
      missing.push('birthday')
    }
    if (!parsed.message) {
      missing.push('message')
    }

    if (missing.length > 0) {
      setVoiceStatus(
        `Could not capture ${missing.join(', ')}. Try: "Name Riya, birthday March 14 1995, message Happy birthday {name}."`,
        true,
      )
      return false
    }

    nameInput.value = parsed.name
    birthdayInput.value = parsed.birthday
    messageInput.value = parsed.message
    return true
  }

  return false
}

function startVoiceInput(target, micButton) {
  if (!SpeechRecognitionClass) {
    setVoiceStatus(
      'Voice input is not supported in this browser. Try Chrome or Safari.',
      true,
    )
    return
  }

  stopActiveRecognition()

  const recognition = new SpeechRecognitionClass()
  recognition.lang = 'en-US'
  recognition.interimResults = false
  recognition.maxAlternatives = 1

  activeRecognition = recognition
  activeMicButton = micButton
  micButton.classList.add('listening')
  setVoiceStatus(
    target === 'all'
      ? 'Listening for name, birthday, and message...'
      : `Listening for ${target}...`,
  )

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript
    const success = fillFieldFromSpeech(target, transcript)
    if (success) {
      setVoiceStatus(
        target === 'all'
          ? `Captured all fields: "${transcript}"`
          : `Captured ${target}: "${transcript}"`,
      )
    }
  }

  recognition.onerror = (event) => {
    setVoiceStatus(`Voice error: ${event.error}. Please try again.`, true)
  }

  recognition.onend = () => {
    if (activeMicButton) {
      activeMicButton.classList.remove('listening')
      activeMicButton = null
    }
    activeRecognition = null
  }

  recognition.start()
}

function renderTodayList() {
  todayList.innerHTML = ''
  const todays = reminders.filter((item) => isBirthdayToday(item.birthday))

  if (todays.length === 0) {
    todayList.innerHTML =
      '<p class="empty">No birthdays today. You are all caught up.</p>'
    return
  }

  todays.forEach((item) => {
    const node = todayItemTemplate.content.firstElementChild.cloneNode(true)
    node.querySelector('h3').textContent = `Today: ${item.name}`
    node.querySelector('.wish').textContent = renderWish(item.message, item.name)
    todayList.appendChild(node)
  })
}

function renderAllList() {
  allList.innerHTML = ''

  if (reminders.length === 0) {
    allList.innerHTML =
      '<p class="empty">No reminders yet. Add your first birthday above.</p>'
    return
  }

  const sorted = [...reminders].sort(
    (a, b) => daysUntilBirthday(a.birthday) - daysUntilBirthday(b.birthday),
  )

  sorted.forEach((item) => {
    const node = allItemTemplate.content.firstElementChild.cloneNode(true)
    node.querySelector('h3').textContent = item.name

    const days = daysUntilBirthday(item.birthday)
    node.querySelector('.meta').textContent =
      days === 0
        ? `Birthday is today (${formatDate(item.birthday)})`
        : `${formatDate(item.birthday)} • in ${days} day${days === 1 ? '' : 's'}`

    node.querySelector('.wish').textContent = renderWish(item.message, item.name)

    node.querySelector('.danger').addEventListener('click', async () => {
      const ok = await deleteReminderById(item.id)
      if (ok) {
        renderAll()
      }
    })

    allList.appendChild(node)
  })
}

function renderAll() {
  renderTodayList()
  renderAllList()
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()

  const name = nameInput.value.trim()
  const birthday = birthdayInput.value
  const message = messageInput.value.trim()

  if (!name || !birthday || !message) {
    return
  }

  const reminder = {
    id: crypto.randomUUID(),
    name,
    birthday,
    message,
  }

  const ok = await addReminder(reminder)
  if (ok) {
    form.reset()
    setVoiceStatus('Reminder saved.')
    renderAll()
  }
})

micButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const target = button.getAttribute('data-voice-target')
    startVoiceInput(target, button)
  })
})

if (voiceFillAllButton) {
  voiceFillAllButton.addEventListener('click', () => {
    startVoiceInput('all', voiceFillAllButton)
  })
}

if (!SpeechRecognitionClass) {
  setVoiceStatus(
    'Voice input unavailable in this browser. You can still type and save reminders.',
    true,
  )
}

connectDbButton.addEventListener('click', async () => {
  const url = supabaseUrlInput.value.trim()
  const anonKey = supabaseAnonKeyInput.value.trim()
  if (!url || !anonKey) {
    setDbStatus('Enter Supabase URL and anon key first.', true)
    return
  }

  const connected = await connectSupabase(url, anonKey)
  if (connected) {
    await loadReminders()
    renderAll()
  }
})

useLocalOnlyButton.addEventListener('click', async () => {
  supabaseClient = null
  dbMode = 'local'
  clearSupabaseConfig()
  setDbStatus('Using local storage only.')
  await loadReminders()
  renderAll()
})

async function init() {
  const stored = getStoredSupabaseConfig()
  supabaseUrlInput.value = stored.url
  supabaseAnonKeyInput.value = stored.anonKey

  if (stored.url && stored.anonKey) {
    await connectSupabase(stored.url, stored.anonKey)
  } else {
    setDbStatus('Currently using local storage.')
  }

  await loadReminders()
  renderAll()
}

init()
