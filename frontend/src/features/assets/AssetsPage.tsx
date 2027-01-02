import {
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconPigMoney } from '@tabler/icons-react'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { ApiError } from '../../lib/api-client'
import { formatCurrency } from '../../lib/format-currency'
import { type Asset, useAssets, useCreateAsset, useDeleteAsset, useUpdateAsset } from './api'

function CreateAssetForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const createAsset = useCreateAsset()
  const [name, setName] = useState('')
  const [assetType, setAssetType] = useState('')
  const [currentValue, setCurrentValue] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createAsset.mutate(
      { name, asset_type: assetType, current_value: currentValue },
      {
        onSuccess: () => {
          setName('')
          setAssetType('')
          setCurrentValue('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add asset</Button>
      <Modal opened={opened} onClose={close} title="Add asset">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <TextInput
            label="Type (e.g. real_estate, vehicle)"
            value={assetType}
            onChange={(e) => setAssetType(e.target.value)}
            required
          />
          <MoneyInput
            label="Current value"
            value={currentValue}
            onChange={setCurrentValue}
            required
          />
          <Button type="submit" loading={createAsset.isPending}>
            Create asset
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function AssetRow({ asset }: { asset: Asset }) {
  const updateAsset = useUpdateAsset()
  const deleteAsset = useDeleteAsset()
  const [editing, setEditing] = useState(false)
  const [currentValue, setCurrentValue] = useState(asset.current_value)
  // The value when Edit was opened: `asset` itself can be refreshed while editing.
  const [originalValue, setOriginalValue] = useState(asset.current_value)

  /** Starts from the value on screen, without an error left over from an earlier try. */
  function handleEdit() {
    setCurrentValue(asset.current_value)
    setOriginalValue(asset.current_value)
    updateAsset.reset()
    setEditing(true)
  }

  /** Saves only if the user changed the value, so one updated elsewhere isn't put back. */
  function handleSave() {
    if (currentValue !== '' && Number(currentValue) === Number(originalValue)) {
      setEditing(false)
      return
    }
    updateAsset.mutate(
      { id: asset.id, input: { current_value: currentValue } },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      <Group justify="space-between">
        <Group gap="sm">
          <ThemeIcon variant="light" color="gray" size="md" radius="md">
            <IconPigMoney size={16} />
          </ThemeIcon>
          <Text fw={500}>{asset.name}</Text>
          <Badge variant="light">{asset.asset_type}</Badge>
          {editing ? (
            <MoneyInput
              size="xs"
              aria-label="Current value"
              value={currentValue}
              onChange={setCurrentValue}
            />
          ) : (
            <Text c="dimmed">{formatCurrency(asset.current_value)}</Text>
          )}
        </Group>
        <Group gap="xs">
          {editing ? (
            <>
              <Button size="sm" onClick={handleSave} loading={updateAsset.isPending}>
                Save
              </Button>
              <Button size="sm" variant="subtle" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button size="sm" variant="subtle" onClick={handleEdit}>
              Edit
            </Button>
          )}
          <Button
            size="sm"
            variant="subtle"
            color="red"
            onClick={() => deleteAsset.mutate(asset.id)}
            loading={deleteAsset.isPending}
          >
            Delete
          </Button>
        </Group>
      </Group>
      {editing && updateAsset.isError && (
        <Text role="alert" c="red" size="sm" mt="xs" style={{ overflowWrap: 'anywhere' }}>
          {updateAsset.error instanceof ApiError
            ? updateAsset.error.message
            : 'Failed to save the asset.'}
        </Text>
      )}
    </Paper>
  )
}

export function AssetsPage() {
  const { data: assets, isLoading, isLoadingError, refetch } = useAssets()

  return (
    <Stack>
      <Title order={1}>Assets</Title>
      <CreateAssetForm />
      {isLoadingError ? (
        <LoadError what="assets" onRetry={refetch} />
      ) : isLoading || !assets ? (
        <Text>Loading assets…</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {assets.map((asset) => (
            <AssetRow key={asset.id} asset={asset} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
