/**
 * Themes — the page that owns every way the window can look.
 *
 * Three families live here, and the page opens with a full-width category
 * switcher instead of one long scroll: pick «پالت‌های رنگی», «تم‌های تصویری»
 * or «تم‌های عمومی» and the whole of that family appears below, counted and
 * categorised, nothing hidden behind a scrollbar.
 *
 *   1. colour palettes — the ten flat surface palettes, swatch cards;
 *   2. photo themes   — the six built-ins whose background is a bundled
 *                       photograph, cards showing the photograph itself;
 *   3. public themes  — the community catalogue fetched from the project's
 *                       own host, cards showing the remote photograph.
 *
 * A public theme never enters `settings.json`: it is this device's choice,
 * stored in `localStorage`, painted as inline custom properties over the
 * built-in theme, and published from the admin panel without a release.
 * Picking any built-in theme peels the public layer off, because a window
 * that secretly stays somebody else's photograph is not the theme you clicked.
 */
import React, { useEffect, useState } from 'react'
import { Icon, type IconName } from '../components/Icon'
import { Card, PageHeader } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { faPlain } from '../lib/format'
import { THEME_ART } from '../lib/themeArt'
import { wallpaperFor } from '../lib/wallpapers'
import {
  applyPublicTheme,
  fetchPublicThemes,
  readStoredPublicTheme,
  resolveAsset,
  storePublicTheme,
  type PublicTheme
} from '../lib/publicThemes'
import { THEMES, themeMeta, type Settings as SettingsType, type ThemeId } from '@shared/bridge'

const ACCENTS: Array<{ id: SettingsType['accent']; color: string }> = [
  { id: 'cyan', color: '#22d3ee' },
  { id: 'violet', color: '#9b8cfb' },
  { id: 'emerald', color: '#3fd6a4' },
  { id: 'amber', color: '#e8b268' },
  { id: 'rose', color: '#f08a9b' }
]

type SectionId = 'colour' | 'photo' | 'public'

export function Themes(): React.ReactElement {
  const { settings, saveSettings } = useStore()
  const { t, pick } = useI18n()
  const accentColor = ACCENTS.find((accent) => accent.id === settings.accent)?.color ?? ACCENTS[0].color

  /* null = still fetching, so the section can show its loading line. */
  const [catalogue, setCatalogue] = useState<PublicTheme[] | null>(null)
  const [publicId, setPublicId] = useState<string | null>(() => readStoredPublicTheme()?.id ?? null)
  const [section, setSection] = useState<SectionId>('colour')

  useEffect(() => {
    let alive = true
    void fetchPublicThemes().then((themes) => {
      if (alive) setCatalogue(themes)
    })
    return () => {
      alive = false
    }
  }, [])

  const activeId = themeMeta(settings.theme).id
  const colourThemes = THEMES.filter((theme) => theme.family === 'colour')
  const photoThemes = THEMES.filter((theme) => theme.family === 'photo')

  /* The switcher up top: one full-width button per family, with the count of
     what is inside it, so the categories are visible before the first click. */
  const tabs: Array<{ id: SectionId; icon: IconName; label: string; count: number | null }> = [
    { id: 'colour', icon: 'palette', label: t('themeSectionColour'), count: colourThemes.length },
    { id: 'photo', icon: 'image', label: t('themePhotoField'), count: photoThemes.length },
    { id: 'public', icon: 'globe', label: t('themeSectionPublic'), count: catalogue === null ? null : catalogue.length }
  ]

  const chooseBuiltIn = (id: ThemeId): void => {
    // A built-in choice is a promise about how the window looks; keeping a
    // downloaded photograph on top of it would break that promise silently.
    if (publicId) {
      storePublicTheme(null)
      applyPublicTheme(null)
      setPublicId(null)
    }
    saveSettings({ theme: id })
  }

  const choosePublic = (theme: PublicTheme): void => {
    storePublicTheme(theme)
    applyPublicTheme(theme)
    setPublicId(theme.id)
  }

  const clearPublic = (): void => {
    storePublicTheme(null)
    applyPublicTheme(null)
    setPublicId(null)
  }

  return (
    <div className="themes-page">
      <PageHeader title={t('navThemes')} description={t('themesIntro')} />

      <div className="themes-tabs" role="tablist" aria-label={t('navThemes')}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`themes-tab-${tab.id}`}
            aria-selected={section === tab.id}
            aria-controls={`themes-panel-${tab.id}`}
            className={`themes-tabs__btn ${section === tab.id ? 'themes-tabs__btn--on' : ''}`}
            onClick={() => setSection(tab.id)}
          >
            <Icon name={tab.icon} size={15} />
            <span className="themes-tabs__label">{tab.label}</span>
            <span className="themes-tabs__count">{tab.count === null ? '…' : faPlain(tab.count)}</span>
          </button>
        ))}
      </div>

      {section === 'colour' ? (
        <div role="tabpanel" id="themes-panel-colour" aria-labelledby="themes-tab-colour">
          <Card className="themes-section">
            <div className="card__subtitle">{t('themeHint')}</div>
            <div className="theme-picker" role="radiogroup" aria-label={t('themeSectionColour')}>
              {colourThemes.map((theme) => {
                const active = publicId === null && activeId === theme.id
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`theme-card ${active ? 'theme-card--active' : ''}`}
                    title={pick(theme.label)}
                    onClick={() => chooseBuiltIn(theme.id)}
                  >
                    {/* The preview paints the theme's own surfaces, so it looks
                        the same whatever theme is currently active. */}
                    <span className="theme-card__preview" style={{ background: theme.swatch.base }}>
                      <img className="theme-card__art" src={THEME_ART[theme.id]} alt="" draggable={false} />
                      <span className="theme-card__bar" style={{ background: theme.swatch.raised }} />
                      <span className="theme-card__line" style={{ background: theme.swatch.text }} />
                      <span className="theme-card__dot" style={{ background: accentColor }} />
                    </span>
                    <span className="theme-card__name">
                      {pick(theme.label)}
                      {active ? <Icon name="check" size={12} /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>
        </div>
      ) : null}

      {section === 'photo' ? (
        <div role="tabpanel" id="themes-panel-photo" aria-labelledby="themes-tab-photo">
          <Card className="themes-section">
            <div className="card__subtitle">{t('themePhotoHint')}</div>
            <div className="theme-picker theme-picker--photo" role="radiogroup" aria-label={t('themePhotoField')}>
              {photoThemes.map((theme) => {
                const active = publicId === null && activeId === theme.id
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`theme-card theme-card--photo ${active ? 'theme-card--active' : ''}`}
                    title={pick(theme.label)}
                    onClick={() => chooseBuiltIn(theme.id)}
                  >
                    {/* The card shows the photograph the theme paints, not a
                        swatch: what you pick is what the window becomes. */}
                    <span className="theme-card__photo-frame">
                      <img className="theme-card__photo" src={wallpaperFor(theme.id)} alt="" draggable={false} />
                    </span>
                    <span className="theme-card__name">
                      {pick(theme.label)}
                      {active ? <Icon name="check" size={12} /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>
        </div>
      ) : null}

      {section === 'public' ? (
        <div role="tabpanel" id="themes-panel-public" aria-labelledby="themes-tab-public">
          <Card className="themes-section">
            <div className="card__subtitle">{t('themePublicHint')}</div>

            {catalogue === null ? (
              <div className="themes-public__status">{t('themePublicLoading')}</div>
            ) : catalogue.length === 0 ? (
              <div className="themes-public__status">{t('themePublicEmpty')}</div>
            ) : (
              <div className="theme-picker theme-picker--photo" role="radiogroup" aria-label={t('themeSectionPublic')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={publicId === null}
                  className={`theme-card theme-card--photo ${publicId === null ? 'theme-card--active' : ''}`}
                  title={t('themePublicClear')}
                  onClick={clearPublic}
                >
                  <span className="theme-card__photo-frame theme-card__photo-frame--none">
                    <Icon name="close" size={18} />
                  </span>
                  <span className="theme-card__name">{t('themePublicClear')}</span>
                </button>
                {catalogue.map((theme) => {
                  const active = publicId === theme.id
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`theme-card theme-card--photo ${active ? 'theme-card--active' : ''}`}
                      title={pick(theme.name)}
                      onClick={() => choosePublic(theme)}
                    >
                      <span className="theme-card__photo-frame">
                        <img
                          className="theme-card__photo"
                          src={resolveAsset(theme.preview)}
                          alt=""
                          draggable={false}
                        />
                      </span>
                      <span className="theme-card__name">
                        {pick(theme.name)}
                        {active ? <Icon name="check" size={12} /> : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  )
}
