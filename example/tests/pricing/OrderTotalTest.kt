fun checkOrderTotalExamples() {
    check(total(LineItem(3, 1)) == 3)
    check(total(LineItem(3, 2)) == 6)
    check(total(LineItem(3, 3)) == 9)
    check(total(LineItem(0, 2)) == 0)
    for (quantity in listOf(0, -1)) {
        val error = runCatching { total(LineItem(3, quantity)) }.exceptionOrNull()
        check(error is IllegalArgumentException && error.message == "数量必须大于等于1")
    }
    check(runCatching { total(LineItem(-1, 2)) }.exceptionOrNull() is IllegalArgumentException)
}
