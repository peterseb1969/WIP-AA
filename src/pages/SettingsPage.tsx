import { useTranslation } from 'react-i18next'
import { Settings } from 'lucide-react'
import AiModelsSection from '../components/AiModelsSection'

// Settings holds the app-wide AI models: providers (Claude among them, with
// its key on its own card), and which model serves each use.
export default function SettingsPage() {
  const { t } = useTranslation()
  return (
    <div className="p-6 max-w-2xl">
      <div className="flex items-center gap-2 mb-1">
        <Settings className="w-5 h-5 text-primary" />
        <h1 className="text-2xl font-bold text-text">{t('settings.title')}</h1>
      </div>
      <AiModelsSection />
    </div>
  )
}
