export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-800 dark:text-gray-200 py-12 px-4">
      <div className="max-w-3xl mx-auto bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm p-8 space-y-6">
        <div className="border-b border-gray-100 dark:border-gray-800 pb-4">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
            Política de Privacidad — MetaBot AI Platform
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Última actualización: diciembre de 2026
          </p>
        </div>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            1. Información que recopilamos
          </h2>
          <p>
            MetaBot AI Platform recopila únicamente la información necesaria para operar la
            automatización de mensajes y comentarios en páginas de Facebook y cuentas profesionales
            de Instagram autorizadas por el usuario:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Nombre y correo electrónico de la cuenta registrada en la plataforma.</li>
            <li>
              Identificadores y tokens de acceso de las Páginas de Facebook y cuentas de Instagram
              Business que el usuario autoriza explícitamente mediante Facebook Login.
            </li>
            <li>
              Contenido de mensajes directos y comentarios recibidos en dichas páginas para generar
              respuestas automatizadas o asistidas por inteligencia artificial.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            2. Uso de la información
          </h2>
          <p>
            Utilizamos los datos exclusivamente para mostrar el historial de conversaciones en el
            panel privado del titular de la cuenta, ejecutar las automatizaciones configuradas y
            enviar respuestas a través de las APIs oficiales de Meta. No vendemos ni compartimos
            datos personales con terceros con fines publicitarios.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            3. Almacenamiento y seguridad
          </h2>
          <p>
            Los datos y credenciales se almacenan en bases de datos seguras con acceso cifrado
            mediante HTTPS. Cada cuenta mantiene su información aislada del resto de los usuarios.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            4. Eliminación de datos
          </h2>
          <p>
            Puedes desconectar tus páginas de Facebook e Instagram en cualquier momento desde la
            sección <strong>Settings</strong> de la plataforma. Si deseas solicitar la eliminación
            completa de tu cuenta y datos asociados, consulta nuestra página de{' '}
            <a href="/data-deletion" className="text-purple-600 dark:text-purple-400 underline">
              Eliminación de Datos
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  )
}
