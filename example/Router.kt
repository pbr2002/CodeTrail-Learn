fun askModel(
    config: Config, server: FakeServer,
    purpose: String
): String {
    val models = config.modelsFor(purpose)
    for ((index, model) in models.withIndex()) {
        try {
            return server.send(model)
        } catch (e: Failure) {
            val canSwitch = e.code in listOf(0, 429, 503)
            if (!canSwitch || index == models.lastIndex) {
                throw e
            }
        }
    }
    error("Empty list")
}
