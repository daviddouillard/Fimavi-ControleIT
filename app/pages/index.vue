<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import ShareBeneficiary from '~/components/ShareBeneficiary.vue'
import ShareResource from '~/components/ShareResource.vue'
import { responseSchema } from '#shared/schemas/checks'
import { decisionWording, type Decision } from '#shared/decisions'

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')
const toast = useToast()

const { data: checks, status, refresh } = await useFetch('/api/me/checks', { default: () => [] })
type Check = (typeof checks.value)[number]
const todo = computed(() => checks.value.filter(c => !c.decision && c.sessionStatus === 'open'))
const done = computed(() => checks.value.filter(c => c.decision))

/** Choix de réponse, avec le vocabulaire du modèle de la ligne (partage, accès, nom de domaine). */
const STYLES: Record<Decision, { icon: string, color: 'success' | 'error' | 'warning' }> = {
  keep: { icon: 'i-lucide-shield-check', color: 'success' },
  remove: { icon: 'i-lucide-shield-x', color: 'error' },
  reassign: { icon: 'i-lucide-user-round-x', color: 'warning' }
}
function choicesFor(template?: string) {
  return (['keep', 'remove', 'reassign'] as const).map(value => ({ value, ...STYLES[value], ...decisionWording(value, template) }))
}
const choiceOf = (decision: Decision | null | undefined, template?: string) => choicesFor(template).find(c => c.value === decision)

// Fenêtre de réponse
const current = ref<Check | null>(null)
const form = reactive<{ decision: Decision | undefined, comment: string }>({ decision: undefined, comment: '' })
const saving = ref(false)
const choices = computed(() => choicesFor(current.value?.template))
const choice = computed(() => choiceOf(form.decision, current.value?.template))
const canSubmit = computed(() => responseSchema.safeParse({ decision: form.decision, comment: form.comment }).success)

/** Informations complémentaires de la ligne (la ressource et le bénéficiaire sont affichés à part). */
const DETAIL_ICONS: Record<string, string> = { 'Tenant': 'i-lucide-building-2', 'Site': 'i-lucide-globe', 'Expiration': 'i-lucide-calendar-clock', 'Échéance': 'i-lucide-calendar-clock', 'Renouvellement automatique': 'i-lucide-refresh-cw', 'Titulaire du domaine': 'i-lucide-building', 'Type de service': 'i-lucide-tag', 'Offre': 'i-lucide-package', 'Autres noms couverts': 'i-lucide-list', 'Domaine principal': 'i-lucide-globe', 'Partagé par': 'i-lucide-user-pen', 'Dossier Sage': 'i-lucide-database', 'Compte Sage': 'i-lucide-key-round', 'Type de compte': 'i-lucide-shield-alert', 'Identifiant Windows': 'i-lucide-id-card', 'Groupes Entra Sage': 'i-lucide-users', 'Écart': 'i-lucide-triangle-alert', 'Rôle Entra': 'i-lucide-shield', 'Niveau de privilège': 'i-lucide-shield-alert', 'Attribution': 'i-lucide-clock', 'Type de titulaire': 'i-lucide-user', 'Origine du compte': 'i-lucide-server', 'Partenaire': 'i-lucide-handshake', 'Rôle obtenu via le groupe': 'i-lucide-users', 'Domaine AD': 'i-lucide-network', 'Groupe AD': 'i-lucide-shield', 'Niveau du groupe': 'i-lucide-shield-alert', 'Membre via le groupe': 'i-lucide-users', 'État du compte': 'i-lucide-user-check', 'Dernière connexion': 'i-lucide-log-in', 'Mot de passe changé le': 'i-lucide-key-round', 'Mot de passe sans expiration': 'i-lucide-key-round', 'Description du compte': 'i-lucide-info' }
const details = computed(() => current.value ? itemFields(current.value.data).filter(f => f.label in DETAIL_ICONS) : [])

function openResponse(check: Check) {
  current.value = check
  form.decision = check.decision ?? undefined
  form.comment = check.comment ?? ''
}

async function submit() {
  const parsed = responseSchema.safeParse({ decision: form.decision, comment: form.comment })
  if (!current.value || !parsed.success) return
  saving.value = true
  try {
    await $fetch(`/api/me/checks/${current.value.id}/response`, { method: 'PUT', body: parsed.data })
    toast.add(parsed.data.decision === 'reassign'
      ? { title: 'Ligne renvoyée à l\'IT', description: 'Elle n\'apparaît plus dans votre liste.', color: 'success' }
      : { title: 'Réponse enregistrée', color: 'success' })
    current.value = null
    await refresh()
  } catch {
    toast.add({ title: 'Réponse non enregistrée', description: 'Réessayez ou contactez l\'IT.', color: 'error' })
  } finally {
    saving.value = false
  }
}

const columns: TableColumn<Check>[] = [
  { accessorKey: 'sessionName', header: 'Campagne', cell: ({ row }) => h('span', { class: 'font-medium' }, row.original.sessionName) },
  { id: 'resource', header: 'Élément à vérifier', cell: ({ row }) => h('div', { class: 'min-w-64 max-w-md' }, [h(ShareResource, { data: row.original.data, label: row.original.label })]) },
  { id: 'beneficiary', header: 'Accès ou échéance', cell: ({ row }) => h('div', { class: 'min-w-56 max-w-xs' }, [h(ShareBeneficiary, { data: row.original.data })]) },
  {
    accessorKey: 'decision',
    header: 'Réponse',
    cell: ({ row }) => {
      const c = choiceOf(row.original.decision, row.original.template)
      return c
        ? h(UBadge, { color: c.color, variant: 'soft', icon: c.icon, label: c.state })
        : h(UBadge, { color: 'neutral', variant: 'soft', icon: 'i-lucide-hourglass', label: 'À faire' })
    }
  },
  {
    accessorKey: 'comment',
    header: 'Commentaire',
    cell: ({ row }) => row.original.comment ? h('p', { class: 'min-w-40 max-w-xs line-clamp-3 break-words', title: row.original.comment }, row.original.comment) : '—'
  },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => row.original.sessionStatus === 'open'
      ? h(UButton, {
          size: 'sm',
          variant: row.original.decision ? 'outline' : 'solid',
          icon: row.original.decision ? 'i-lucide-pencil' : 'i-lucide-message-square-reply',
          label: row.original.decision ? 'Modifier' : 'Répondre',
          onClick: () => openResponse(row.original)
        })
      : null
  }
]
const tableUi = { th: 'whitespace-nowrap', td: 'whitespace-normal align-top py-4' }
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-start gap-4">
      <div class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <UIcon name="i-lucide-list-checks" class="size-6" />
      </div>
      <div>
        <h1 class="text-2xl font-semibold">Mes vérifications</h1>
        <p class="text-muted">
          Pour chaque ligne (partage externe, accès à une boîte partagée, service Gandi, accès Sage), confirmez-la, demandez son arrêt, ou signalez qu'elle ne vous concerne pas.
          Un commentaire est toujours demandé.
        </p>
      </div>
    </div>

    <UCard>
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-hourglass" class="size-5 text-warning" />
          <h2 class="font-medium">À faire ({{ todo.length }})</h2>
        </div>
      </template>
      <UTable :data="todo" :columns="columns" :loading="status === 'pending'" :ui="tableUi" empty="Aucune vérification en attente." />
    </UCard>

    <UCard>
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-circle-check" class="size-5 text-success" />
          <h2 class="font-medium">Déjà répondues ({{ done.length }})</h2>
        </div>
        <p class="mt-1 text-sm text-muted">Vous pouvez changer d'avis tant que la campagne est ouverte.</p>
      </template>
      <UTable :data="done" :columns="columns" :ui="tableUi" empty="Aucune réponse pour l'instant." />
    </UCard>

    <UModal
      :open="current !== null"
      title="Vérifier ce partage"
      :description="current?.sessionName"
      :ui="{ content: 'sm:max-w-2xl' }"
      @update:open="v => { if (!v) current = null }"
    >
      <template #body>
        <div v-if="current" class="space-y-6">
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-xl border border-default p-4">
              <p class="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Ressource partagée</p>
              <ShareResource :data="current.data" :label="current.label" large />
            </div>
            <div class="rounded-xl border border-default p-4">
              <p class="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Partagé avec</p>
              <ShareBeneficiary :data="current.data" />
            </div>
          </div>

          <div v-if="details.length" class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <span v-for="d in details" :key="d.label" class="flex items-center gap-1.5">
              <UIcon :name="DETAIL_ICONS[d.label]!" class="size-4 text-muted" />
              <span class="text-muted">{{ d.label }} :</span> {{ d.value }}
            </span>
          </div>

          <USeparator />

          <form id="response-form" class="space-y-5" @submit.prevent="submit">
            <URadioGroup
              v-model="form.decision"
              legend="Votre réponse"
              variant="card"
              indicator="hidden"
              orientation="horizontal"
              :color="choice?.color ?? 'primary'"
              :items="choices.map(c => ({ label: c.action, description: c.description, value: c.value, icon: c.icon }))"
              :ui="{ fieldset: 'grid gap-3 sm:grid-cols-3', item: 'items-start p-4', legend: 'mb-3 font-medium', icon: 'size-7 mb-1' }"
            />
            <UFormField v-if="choice" label="Commentaire (obligatoire)" :hint="`${form.comment.length}/2000`">
              <UTextarea v-model="form.comment" class="w-full" :rows="4" autoresize :maxlength="2000" :placeholder="choice.placeholder" />
            </UFormField>
          </form>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="current = null">Annuler</UButton>
          <UButton type="submit" form="response-form" icon="i-lucide-check" :loading="saving" :disabled="!canSubmit">
            Enregistrer
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
