export default function DataDeletion() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-800 dark:text-gray-200 py-12 px-4">
      <div className="max-w-3xl mx-auto bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm p-8 space-y-6">
        <div className="border-b border-gray-100 dark:border-gray-800 pb-4">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
            Eliminación de Datos de Usuario — MetaBot AI Platform
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Instrucciones para revocar acceso y eliminar tu información
          </p>
        </div>

        <section className="space-y-3 text-sm leading-relaxed">
          <p>
            De acuerdo con las políticas de la Plataforma de Meta, puedes desconectar tu cuenta y
            eliminar los datos asociados siguiendo cualquiera de estos pasos:
          </p>
          <ol className="list-decimal pl-5 space-y-2">
            <li>
              Inicia sesión en <strong>MetaBot AI Platform</strong>, ve a{' '}
              <strong>Settings</strong> y haz clic en el botón de desconectar cuenta de Facebook e
              Instagram. Esto borra inmediatamente los tokens e identificadores de tu Fanpage.
            </li>
            <li>
              También puedes revocar el acceso desde tu cuenta de Facebook en{' '}
              <strong>Configuración y privacidad → Configuración → Integraciones comerciales</strong>{' '}
              y eliminar la app <strong>MetaBot AI</strong>.
            </li>
            <li>
              Para solicitar la eliminación total de tu cuenta, historial de mensajes y catálogo,
              escribe desde tu correo registrado indicando el asunto{' '}
              <em>&quot;Eliminación de datos&quot;</em>.
            </li>
          </ol>
        </section>
      </div>
    </div>
  )
}
