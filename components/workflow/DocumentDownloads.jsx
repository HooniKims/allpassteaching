import styles from './DocumentDownloads.module.css';

export function DocumentDownloads({ label, disabled, onSave, showSaveLabel = false }) {
    return <div className={styles.downloads}>
        <button type="button" disabled={disabled} onClick={() => onSave('hwp')}>{label} 한글 파일 만들기</button>
        {['pdf', 'hwpx'].map(format => (
            <button key={format} type="button" className="secondary-button" disabled={disabled} onClick={() => onSave(format)}>
                {label} {format.toUpperCase()}{showSaveLabel ? ' 저장' : ''}
            </button>
        ))}
    </div>;
}
