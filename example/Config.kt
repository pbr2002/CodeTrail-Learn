class Config(val models: List<String>) {
    fun modelsFor(purpose: String): List<String> {
        return if (purpose == "match") models
               else listOf("A")
    }
}
