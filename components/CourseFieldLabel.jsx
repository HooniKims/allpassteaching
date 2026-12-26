const drawings = {
    school: <>
        <path d="M4 10v11h16V10M12 6V2h6v3h-6" />
        <path fill="#ffe776" d="M2 11 12 5l10 6H2Z" />
        <path d="M10 21v-6h4v6M7 14v2m10-2v2" />
    </>,
    grade: <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path fill="#ffe776" d="M3 10V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3H3Z" />
        <path d="M8 3v4m8-4v4m-7 8 2 2 4-4" />
    </>,
    subject: <>
        <path d="M12 7Q8 4 2 5v14q6-1 10 2 4-3 10-2V5q-6-1-10 2Zm0 0v14M5 10l4 1m-4 3 4 1" />
        <path fill="#ffe776" d="M15 6v8l2-2 2 1V5l-4 1Z" />
    </>,
};

export function CourseFieldLabel({ icon, children }) {
    return <span className="course-field-label">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="white" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
            {drawings[icon]}
        </svg>
        {children}
    </span>;
}
