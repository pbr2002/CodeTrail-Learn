data class LineItem(val unitPrice: Int, val quantity: Int)

fun total(item: LineItem): Int {
    require(item.quantity >= 1) { "数量必须大于等于1" }
    require(item.unitPrice >= 0)
    return item.unitPrice * item.quantity
}
