import { Link } from 'react-router-dom'
import { monitorRules } from '../../shared/monitor'
import { ResearchSettings } from './Research'
import { ConnectionSettings } from '../components/ConnectionSettings'
import { PageHeader, PanelHeading } from '../components/ui'

export function Settings() {
  return (
    <div className="page-stack">
      <PageHeader title="Ayarlar" description="Otomatik taramada kullanılan piyasa ve rapor bağlantılarını yönet." />
      <div className="two-col settings-grid">
        <section className="panel fundamental-panel">
          <PanelHeading title="Tarama ölçütleri" />
          <div className="fundamental-body">
            <p>Tarama BIST Tüm (XUTUM) endeksinin güncel üyelerini kapsar. Alım adayı için temel puan en az {monitorRules.fundamentalMin}, teknik puan en az {monitorRules.technicalMin} ve birleşik puan en az {monitorRules.combinedMin} olmalı.</p>
            <p>Birleşik puanın %{monitorRules.fundamentalWeight * 100}’ı temel, %{monitorRules.technicalWeight * 100}’ı teknik puandan gelir.</p>
            <Link to="/" className="text-link">Tarama panelini aç</Link>
          </div>
        </section>
        <section className="panel fundamental-panel">
          <PanelHeading title="Rapor planı" />
          <div className="fundamental-body">
            <p>Tarama uygulama açıkken işlem takvimine göre çalışır. Açılış öncesi raporu sürekli işlemlerden 20 dakika önce başlar. Seans içinde teknik ve temel tarama 15 dakikada bir çalışır. Liste değişimleri ve mali tablo güncellemeleri rapora eklenir.</p>
            <p>Kapanış raporu kaynakta kapanış doğrulanınca hazır olur. Haftanın son işlem gününde haftalık özet de kaydedilir.</p>
            <Link to="/bildirimler" className="text-link">Raporları aç</Link>
          </div>
        </section>
        <ConnectionSettings />
      </div>
      <ResearchSettings />
    </div>
  )
}
